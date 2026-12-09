package app

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/endpoint"
	"saffron/internal/settings"
)

func TestEffectiveUpdateVersion(t *testing.T) {
	old := updateVersion
	defer func() { updateVersion = old }()
	updateVersion = "0.2.0-nightly.8"
	if got := effectiveUpdateVersion(); got != "0.2.0-nightly.8" {
		t.Fatalf("effectiveUpdateVersion() = %q", got)
	}
	updateVersion = ""
	if got := effectiveUpdateVersion(); got != version {
		t.Fatalf("effectiveUpdateVersion() = %q, want package version %q", got, version)
	}
}

func TestUpdateSupportFor(t *testing.T) {
	tests := []struct {
		name     string
		goos     string
		version  string
		key      string
		appimage string
		want     bool
		reason   string
	}{
		{"development build", "darwin", "dev", "key", "", false, "development"},
		{"missing version", "windows", "", "key", "", false, "development"},
		{"unsigned release build", "darwin", "1.2.3", "", "", false, "unsigned-build"},
		{"linux package", "linux", "1.2.3", "key", "", false, "linux-package"},
		{"linux appimage", "linux", "1.2.3", "key", "/tmp/Saffron.AppImage", true, ""},
		{"windows", "windows", "1.2.3", "key", "", true, ""},
		{"key whitespace", "windows", "1.2.3", " key\n", "", true, ""},
		{"macos", "darwin", "1.2.3", "key", "", true, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, reason := updateSupportFor(tt.goos, tt.version, tt.key, tt.appimage)
			if got != tt.want || reason != tt.reason {
				t.Fatalf("updateSupportFor() = %v, %q; want %v, %q", got, reason, tt.want, tt.reason)
			}
		})
	}
}

func TestUnsupportedUpdateStatus(t *testing.T) {
	c := &updateController{supported: false, reason: "linux-package", current: "1.2.3"}
	status := c.status()
	if status.Supported || status.State != "unsupported" || status.Reason != "linux-package" || status.CurrentVersion != "1.2.3" {
		t.Fatalf("unexpected status: %+v", status)
	}
	if err := c.require(); err == nil {
		t.Fatal("unsupported installation must reject update operations")
	}
}

type updaterTestHost struct {
	mu     sync.Mutex
	events []string
}

func (h *updaterTestHost) Emit(name string, data ...any) bool {
	h.mu.Lock()
	h.events = append(h.events, name)
	h.mu.Unlock()
	return true
}

func (h *updaterTestHost) OnEvent(name string, callback func(payload any)) func() {
	return func() {}
}

func (h *updaterTestHost) OpenWindow(updater.WindowOptions) updater.WindowHandle {
	return nil
}

func (h *updaterTestHost) Quit() {}

func (h *updaterTestHost) hasEvent(name string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, event := range h.events {
		if event == name {
			return true
		}
	}
	return false
}

type updaterFixture struct {
	controller       *updateController
	host             *updaterTestHost
	artifactRequests *atomic.Int32
}

func newUpdaterFixture(t *testing.T, tamperPayload bool) *updaterFixture {
	t.Helper()
	payload := []byte("verified update payload")
	servedPayload := payload
	if tamperPayload {
		servedPayload = append([]byte(nil), payload...)
		servedPayload[0] ^= 1
	}

	publicKey, privateKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(payload)
	signature := ed25519.Sign(privateKey, digest[:])
	publicKeyDER, err := x509.MarshalPKIXPublicKey(publicKey)
	if err != nil {
		t.Fatal(err)
	}

	artifactRequests := &atomic.Int32{}
	mux := http.NewServeMux()
	mux.HandleFunc("/update.json", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		manifest := map[string]any{
			"schemaVersion": 1,
			"version":       "2.0.0",
			"channel":       "stable",
			"name":          "Saffron 2.0.0",
			"notes":         "test update",
			"artifacts": []map[string]any{{
				"platform":      runtime.GOOS,
				"arch":          runtime.GOARCH,
				"url":           "payload.bin",
				"filename":      "payload.bin",
				"filetype":      "bin",
				"size":          len(payload),
				"digestAlgo":    "sha256",
				"digest":        base64.StdEncoding.EncodeToString(digest[:]),
				"signatureAlgo": "ed25519",
				"signature":     base64.StdEncoding.EncodeToString(signature),
			}},
		}
		_ = json.NewEncoder(w).Encode(manifest)
	})
	mux.HandleFunc("/payload.bin", func(w http.ResponseWriter, _ *http.Request) {
		artifactRequests.Add(1)
		_, _ = w.Write(servedPayload)
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	provider, err := endpoint.New(endpoint.Config{URL: server.URL + "/update.json", Channel: "stable"})
	if err != nil {
		t.Fatal(err)
	}
	host := &updaterTestHost{}
	u := updater.New(host)
	if err = u.Init(updater.Config{
		CurrentVersion: "1.0.0",
		Providers:      []updater.Provider{provider},
		PublicKey:      publicKeyDER,
		Channel:        "stable",
		Window:         updater.WindowNone,
	}); err != nil {
		t.Fatal(err)
	}
	return &updaterFixture{
		controller:       &updateController{updater: u, supported: true, current: "1.0.0"},
		host:             host,
		artifactRequests: artifactRequests,
	}
}

func updaterTestContext(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	return ctx
}

func TestUpdateControllerCheckDoesNotDownloadAndDownloadStagesUpdate(t *testing.T) {
	fixture := newUpdaterFixture(t, false)
	ctx := updaterTestContext(t)

	status, err := fixture.controller.check(ctx)
	if err != nil {
		t.Fatalf("check failed: %v", err)
	}
	if status.State != string(updater.StateAvailable) || status.Version != "2.0.0" || status.Notes != "test update" {
		t.Fatalf("unexpected status after check: %+v", status)
	}
	if got := fixture.artifactRequests.Load(); got != 0 {
		t.Fatalf("check downloaded the artifact %d time(s) before confirmation", got)
	}
	if !fixture.host.hasEvent(updater.EventUpdateAvailable) {
		t.Fatal("check did not emit update-available")
	}

	status, err = fixture.controller.download(ctx)
	if err != nil {
		t.Fatalf("download failed: %v", err)
	}
	staged := fixture.controller.updater.DownloadedPath()
	if staged == "" {
		t.Fatal("successful download did not produce a staged payload")
	}
	defer os.RemoveAll(filepath.Dir(staged))
	if status.State != string(updater.StateReady) || status.Version != "2.0.0" || status.Error != "" {
		t.Fatalf("unexpected status after download: %+v", status)
	}
	if got := fixture.artifactRequests.Load(); got != 1 {
		t.Fatalf("artifact downloaded %d times, want 1", got)
	}
	for _, event := range []string{updater.EventDownloadStarted, updater.EventVerifying, updater.EventInstalling, updater.EventUpdateReady} {
		if !fixture.host.hasEvent(event) {
			t.Fatalf("download did not emit %s", event)
		}
	}
}

func TestUpdateControllerIgnoresBindingCancellation(t *testing.T) {
	fixture := newUpdaterFixture(t, false)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	status, err := fixture.controller.check(ctx)
	if err != nil {
		t.Fatalf("check with a cancelled binding context failed: %v", err)
	}
	if status.State != string(updater.StateAvailable) {
		t.Fatalf("unexpected status after cancelled-context check: %+v", status)
	}

	status, err = fixture.controller.download(ctx)
	if err != nil {
		t.Fatalf("download with a cancelled binding context failed: %v", err)
	}
	staged := fixture.controller.updater.DownloadedPath()
	if staged == "" {
		t.Fatal("successful cancelled-context download did not produce a staged payload")
	}
	defer os.RemoveAll(filepath.Dir(staged))
	if status.State != string(updater.StateReady) {
		t.Fatalf("unexpected status after cancelled-context download: %+v", status)
	}
}

func TestUpdateControllerRejectsTamperedPayload(t *testing.T) {
	fixture := newUpdaterFixture(t, true)
	ctx := updaterTestContext(t)

	status, err := fixture.controller.check(ctx)
	if err != nil {
		t.Fatalf("check failed: %v", err)
	}
	if status.State != string(updater.StateAvailable) {
		t.Fatalf("unexpected status after check: %+v", status)
	}
	status, err = fixture.controller.download(ctx)
	if err == nil {
		t.Fatal("tampered payload was accepted")
	}
	if !strings.Contains(err.Error(), "digest mismatch") {
		t.Fatalf("tampered payload failed with %q, want digest mismatch", err)
	}
	if status.State != string(updater.StateError) || !strings.Contains(status.Error, "digest mismatch") {
		t.Fatalf("unexpected status after tampered download: %+v", status)
	}
	if !fixture.host.hasEvent(updater.EventError) {
		t.Fatal("tampered payload did not emit updater error")
	}
}

type staticUpdateSourceReader struct {
	raw json.RawMessage
}

func (r *staticUpdateSourceReader) Get(scope, key string) (json.RawMessage, bool, error) {
	if scope != "core" || key != settings.UpdateSourceSettingKey {
		return nil, false, nil
	}
	return r.raw, true, nil
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func updateTestResponse(request *http.Request, body string) *http.Response {
	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader(body)),
		Request:    request,
	}
}

func TestDynamicUpdateProviderUsesCurrentSource(t *testing.T) {
	reader := &staticUpdateSourceReader{raw: json.RawMessage(`{"channel":"stable","mode":"default"}`)}
	provider := &dynamicUpdateProvider{reader: reader}
	config, _, err := provider.config()
	if err != nil {
		t.Fatal(err)
	}
	if config.URL != settings.StableUpdateManifestURL || config.Channel != "stable" {
		t.Fatalf("unexpected stable config: %+v", config)
	}

	reader.raw = json.RawMessage(`{"channel":"nightly","mode":"default"}`)
	config, _, err = provider.config()
	if err != nil {
		t.Fatal(err)
	}
	if config.URL != settings.NightlyUpdateManifestURL || config.Channel != "nightly" {
		t.Fatalf("unexpected nightly config: %+v", config)
	}
}

func TestEndpointProviderUsesNightlyPrereleaseSemverOrder(t *testing.T) {
	payload := []byte("payload")
	digest := sha256.Sum256(payload)
	manifest := func(version, channel string) string {
		return fmt.Sprintf(`{"schemaVersion":1,"version":%q,"channel":%q,"artifacts":[{"platform":%q,"arch":%q,"url":"payload.bin","filename":"payload.bin","filetype":"bin","size":%d,"digestAlgo":"sha256","digest":%q}]}`,
			version, channel, runtime.GOOS, runtime.GOARCH, len(payload), base64.StdEncoding.EncodeToString(digest[:]))
	}
	reader := &staticUpdateSourceReader{raw: json.RawMessage(`{"channel":"nightly","mode":"custom","url":"http://updates.test/nightly.json"}`)}
	for _, test := range []struct {
		name           string
		manifest       string
		channel        string
		currentVersion string
		wantUpdate     bool
	}{
		{"stable to nightly", manifest("0.2.0-nightly.8", "nightly"), "nightly", "0.1.0", true},
		{"next nightly", manifest("0.2.0-nightly.9", "nightly"), "nightly", "0.2.0-nightly.8", true},
		{"same nightly", manifest("0.2.0-nightly.8", "nightly"), "nightly", "0.2.0-nightly.8", false},
		{"nightly to stable", manifest("0.2.0", "stable"), "stable", "0.2.0-nightly.8", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				return updateTestResponse(r, test.manifest), nil
			})}
			provider := &dynamicUpdateProvider{reader: reader, client: client}
			reader.raw = json.RawMessage(fmt.Sprintf(`{"channel":%q,"mode":"custom","url":"http://updates.test/update.json"}`, test.channel))
			release, err := provider.Check(context.Background(), updater.CheckRequest{CurrentVersion: test.currentVersion, Platform: runtime.GOOS, Arch: runtime.GOARCH})
			if err != nil {
				t.Fatal(err)
			}
			if (release != nil) != test.wantUpdate {
				t.Fatalf("release = %+v, wantUpdate %v", release, test.wantUpdate)
			}
		})
	}
}

func TestDynamicUpdateProviderRereadsCustomSourceAndRejectsStaleDownload(t *testing.T) {
	payload := []byte("payload")
	digest := sha256.Sum256(payload)
	manifest := func(version string) string {
		return fmt.Sprintf(`{"schemaVersion":1,"version":%q,"channel":"stable","artifacts":[{"platform":%q,"arch":%q,"url":"payload.bin","filename":"payload.bin","filetype":"bin","size":%d,"digestAlgo":"sha256","digest":%q}]}`,
			version, runtime.GOOS, runtime.GOARCH, len(payload), base64.StdEncoding.EncodeToString(digest[:]))
	}
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/one.json":
			return updateTestResponse(r, manifest("2.0.0")), nil
		case "/two.json":
			return updateTestResponse(r, manifest("3.0.0")), nil
		case "/payload.bin":
			return updateTestResponse(r, string(payload)), nil
		default:
			return &http.Response{StatusCode: http.StatusNotFound, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
		}
	})}
	reader := &staticUpdateSourceReader{raw: json.RawMessage(`{"channel":"stable","mode":"custom","url":"http://updates.test/one.json"}`)}
	provider := &dynamicUpdateProvider{reader: reader, client: client}
	request := updater.CheckRequest{CurrentVersion: "1.0.0", Platform: runtime.GOOS, Arch: runtime.GOARCH}

	release, err := provider.Check(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	if release == nil || release.Version != "2.0.0" {
		t.Fatalf("unexpected first release: %+v", release)
	}

	reader.raw = json.RawMessage(`{"channel":"stable","mode":"custom","url":"http://updates.test/two.json"}`)
	release, err = provider.Check(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	if release == nil || release.Version != "3.0.0" {
		t.Fatalf("unexpected second release: %+v", release)
	}

	reader.raw = json.RawMessage(`{"channel":"stable","mode":"custom","url":"http://updates.test/one.json"}`)
	if err = provider.Download(context.Background(), release, io.Discard, func(int64, int64) {}); err == nil || !strings.Contains(err.Error(), "update source changed") {
		t.Fatalf("stale source download error = %v", err)
	}
}
