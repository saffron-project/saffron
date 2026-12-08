package market

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"saffron/internal/store"
	"strings"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// ghSetup creates a TLS test server and a client that rewrites api.github.com
// to it, so GitHub resolution tests never touch the real network.
func ghSetupDynamic(t *testing.T, releaseJSON func() string, assets map[string][]byte) (*Service, string) {
	t.Helper()
	dir := t.TempDir()
	db, e := store.Open(filepath.Join(dir, "db"))
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { db.DB.Close() })
	plugins, e := plugin.New(db.DB, nil, filepath.Join(dir, "config"), "1.0.0", nil)
	if e != nil {
		t.Fatal(e)
	}
	var server *httptest.Server
	server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/o/r/releases/latest":
			current := releaseJSON()
			if current == "429" {
				w.WriteHeader(429)
				return
			}
			if current == "" {
				http.NotFound(w, r)
				return
			}
			w.Write([]byte(strings.ReplaceAll(current, "__SERVER__", server.URL)))
		case "/asset.zip", "/asset1.zip", "/asset2.zip":
			if body, ok := assets[r.URL.Path]; ok {
				w.Write(body)
				return
			}
			http.NotFound(w, r)
		case "/index.json":
			w.Write([]byte(`{"schema":1,"generatedAt":"2026-01-01T00:00:00Z","plugins":[]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	target, _ := url.Parse(server.URL)
	base := server.Client().Transport
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		clone := req.Clone(req.Context())
		if strings.EqualFold(clone.URL.Hostname(), "api.github.com") {
			clone.URL.Scheme = target.Scheme
			clone.URL.Host = target.Host
		}
		return base.RoundTrip(clone)
	})}
	os.Setenv("SAFFRON_MARKET_INDEX", server.URL+"/index.json")
	t.Cleanup(func() { os.Unsetenv("SAFFRON_MARKET_INDEX") })
	s, e := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), client, nil)
	if e != nil {
		t.Fatal(e)
	}
	return s, server.URL
}

func ghSetup(t *testing.T, releaseJSON string, pkg []byte) (*Service, string) {
	return ghSetupDynamic(t, func() string { return releaseJSON }, map[string][]byte{"/asset.zip": pkg})
}

func TestResolveDirectLinkAndInstall(t *testing.T) {
	pkg := pluginZip(t, "test.direct", "1.2.0")
	s, server := ghSetup(t, "", pkg)
	b := NewBinding(s)
	pv, e := b.Resolve(server + "/asset.zip")
	if e != nil {
		t.Fatal(e)
	}
	if pv.ID != "test.direct" || pv.Version != "1.2.0" || pv.Token == "" {
		t.Fatalf("preview %+v", pv)
	}
	info, e := b.InstallPreview(pv.Token)
	if e != nil {
		t.Fatal(e)
	}
	if info.Version != "1.2.0" || info.Origin.Kind != "url" {
		t.Fatalf("info %+v", info)
	}
	if _, e = os.Stat(filepath.Join(s.dir, "..", "plugins", "test.direct", "main.js")); e != nil {
		t.Fatal(e)
	}
	// token consumed
	if _, e = b.InstallPreview(pv.Token); apperr.CodeOf(e) != apperr.NotFound {
		t.Fatal("token should be single use")
	}
}

func TestResolveGitHubRepo(t *testing.T) {
	pkg := pluginZip(t, "test.gh", "0.9.0")
	release := `{"tag_name":"v0.9.0","assets":[{"name":"test.gh.zip","browser_download_url":"__SERVER__/asset.zip","content_type":"application/zip"}]}`
	s, _ := ghSetup(t, release, pkg)
	pv, e := NewBinding(s).Resolve("https://GitHub.com/o/r.git/")
	if e != nil {
		t.Fatal(e)
	}
	if pv.ID != "test.gh" || pv.Source != "https://github.com/o/r" {
		t.Fatalf("preview %+v", pv)
	}
	info, e := NewBinding(s).InstallPreview(pv.Token)
	if e != nil || info.Origin.Ref != "https://github.com/o/r" {
		t.Fatalf("info %+v err %v", info, e)
	}
}

func TestResolveRejectsHTTPAndGarbage(t *testing.T) {
	s, _ := ghSetup(t, "", nil)
	b := NewBinding(s)
	for _, raw := range []string{"http://evil.example.com/p.zip", "ftp://x", "https://user:secret@example.com/p.zip"} {
		if _, e := b.Resolve(raw); apperr.CodeOf(e) != apperr.Invalid {
			t.Fatalf("%s should be rejected: %v", raw, e)
		}
	}
}

func TestHTTPLoopbackIsNotAUserInstallBypass(t *testing.T) {
	// Even when the index override explicitly enables loopback HTTP for tests,
	// user-entered package URLs still have to be HTTPS.
	httpServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"schema":1,"generatedAt":"2026-01-01T00:00:00Z","plugins":[]}`))
	}))
	defer httpServer.Close()
	dir := t.TempDir()
	db, e := store.Open(filepath.Join(dir, "db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	plugins, e := plugin.New(db.DB, nil, filepath.Join(dir, "config"), "1.0.0", nil)
	if e != nil {
		t.Fatal(e)
	}
	os.Setenv("SAFFRON_MARKET_INDEX", httpServer.URL+"/index.json")
	defer os.Unsetenv("SAFFRON_MARKET_INDEX")
	s, e := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), nil, nil)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = NewBinding(s).Resolve(httpServer.URL + "/plugin.zip"); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatalf("loopback user URL should remain rejected: %v", e)
	}
}

func TestRedirectToHTTPRejected(t *testing.T) {
	plain := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer plain.Close()
	var secure *httptest.Server
	secure = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/index.json":
			w.Write([]byte(`{"schema":1,"generatedAt":"2026-01-01T00:00:00Z","plugins":[]}`))
		case "/redirect.zip":
			http.Redirect(w, r, plain.URL+"/plugin.zip", http.StatusFound)
		default:
			http.NotFound(w, r)
		}
	}))
	defer secure.Close()
	dir := t.TempDir()
	db, e := store.Open(filepath.Join(dir, "db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	plugins, e := plugin.New(db.DB, nil, filepath.Join(dir, "config"), "1.0.0", nil)
	if e != nil {
		t.Fatal(e)
	}
	os.Setenv("SAFFRON_MARKET_INDEX", secure.URL+"/index.json")
	defer os.Unsetenv("SAFFRON_MARKET_INDEX")
	s, e := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), secure.Client(), nil)
	if e != nil {
		t.Fatal(e)
	}
	_, e = NewBinding(s).Resolve(secure.URL + "/redirect.zip")
	var appErr *apperr.Error
	if !errors.As(e, &appErr) || appErr.Code != apperr.Invalid || appErr.Params["reason"] != "https" {
		t.Fatalf("expected https redirect rejection, got %#v", e)
	}
}

func TestNetworkErrorIsSanitized(t *testing.T) {
	dir := t.TempDir()
	db, e := store.Open(filepath.Join(dir, "db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	plugins, e := plugin.New(db.DB, nil, filepath.Join(dir, "config"), "1.0.0", nil)
	if e != nil {
		t.Fatal(e)
	}
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		return nil, fmt.Errorf("dial %s failed", req.URL.String())
	})}
	s, e := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), client, nil)
	if e != nil {
		t.Fatal(e)
	}
	_, e = s.download("https://example.com/p.zip?token=secret", "", 0, 50*1024*1024)
	var appErr *apperr.Error
	if !errors.As(e, &appErr) || strings.Contains(appErr.Detail, "token=secret") || strings.Contains(appErr.Detail, "secret") {
		t.Fatalf("unsanitized network error: %#v", e)
	}
}

func TestPreviewTamperRejected(t *testing.T) {
	pkg := pluginZip(t, "test.tamper", "1.0.0")
	s, server := ghSetup(t, "", pkg)
	b := NewBinding(s)
	pv, e := b.Resolve(server + "/asset.zip")
	if e != nil {
		t.Fatal(e)
	}
	// corrupt the staged zip
	token := pv.Token
	zipPath := s.previews[token].zip
	os.WriteFile(zipPath, []byte("corrupted"), 0600)
	if _, e = b.InstallPreview(token); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal("tampered staging should be rejected")
	}
}

func TestPreviewExpiresAndIsCleaned(t *testing.T) {
	pkg := pluginZip(t, "test.expire", "1.0.0")
	s, server := ghSetup(t, "", pkg)
	b := NewBinding(s)
	pv, e := b.Resolve(server + "/asset.zip")
	if e != nil {
		t.Fatal(e)
	}
	staged := s.previews[pv.Token]
	now := time.Now()
	s.now = func() time.Time { return now.Add(11 * time.Minute) }
	if _, e = b.InstallPreview(pv.Token); apperr.CodeOf(e) != apperr.NotFound {
		t.Fatalf("expired preview should be not_found: %v", e)
	}
	if _, e = os.Stat(staged.zip); !os.IsNotExist(e) {
		t.Fatal("expired preview zip should be removed")
	}
	if _, e = os.Stat(staged.dir); !os.IsNotExist(e) {
		t.Fatal("expired preview directory should be removed")
	}
}

func TestResolveValidatesCompleteManifest(t *testing.T) {
	manifest := `{"id":"test.bad","name":"Bad","version":"1.0.0","apiVersion":1,"type":"feature"}`
	pkg := zipBytes(t, map[string]string{"saffron-plugin.json": manifest})
	s, server := ghSetup(t, "", pkg)
	_, e := NewBinding(s).Resolve(server + "/asset.zip")
	var appErr *apperr.Error
	if !errors.As(e, &appErr) || appErr.Code != apperr.Invalid || appErr.Params["reason"] != "manifest" {
		t.Fatalf("invalid full manifest should be rejected at preview: %#v", e)
	}
}

func TestReadmeFetchAndCache(t *testing.T) {
	readme := []byte("# Hello\n\nsome text")
	pkg := pluginZip(t, "test.rm", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	entry := indexPluginEntry("test.rm", "1.0.0", pkg, map[string]any{"readme": map[string]any{"url": "__SERVER__/readme.md", "sha256": sha256of(readme), "size": len(readme)}})
	entry2 := indexPluginEntry("test.none", "1.0.0", pkg, nil)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry, entry2}), env.server.URL)
	routes["/readme.md"] = readme
	b := NewBinding(env.s)
	if _, e := b.Catalog(true); e != nil {
		t.Fatal(e)
	}
	out, e := b.Readme("test.rm")
	if e != nil {
		t.Fatal(e)
	}
	if out != string(readme) {
		t.Fatal(out)
	}
	// cached copy exists and is served when server no longer has it
	delete(routes, "/readme.md")
	out, e = b.Readme("test.rm")
	if e != nil || out != string(readme) {
		t.Fatal("cache should serve readme")
	}
	// no readme case
	if out, e = b.Readme("test.none"); e != nil || out != "" {
		t.Fatal("expected empty readme")
	}
	if _, e = b.Readme("test.missing"); apperr.CodeOf(e) != apperr.NotFound {
		t.Fatal("unknown id should be not_found")
	}
}

func TestReadmeValidationErrors(t *testing.T) {
	pkg := pluginZip(t, "test.rm", "1.0.0")
	for _, tc := range []struct {
		name    string
		content []byte
		reason  string
	}{
		{"too large", make([]byte, 512*1024+1), "readme"},
		{"not utf8", []byte{0xff, 0xfe}, "readme"},
		{"checksum", []byte("checksum"), "checksum"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			routes := map[string][]byte{}
			env := setup(t, routes)
			sha := sha256of(tc.content)
			size := len(tc.content)
			if tc.reason == "checksum" {
				sha = strings.Repeat("0", 64)
			}
			if tc.name == "too large" {
				// The metadata itself remains within the index limit; the actual
				// response crosses it and must be rejected while downloading.
				size = 512 * 1024
			}
			entry := indexPluginEntry("test.rm", "1.0.0", pkg, map[string]any{"readme": map[string]any{"url": "__SERVER__/readme.md", "sha256": sha, "size": size}})
			routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry}), env.server.URL)
			routes["/readme.md"] = tc.content
			b := NewBinding(env.s)
			if _, e := b.Catalog(true); e != nil {
				t.Fatal(e)
			}
			_, e := b.Readme("test.rm")
			var appErr *apperr.Error
			if !errors.As(e, &appErr) || appErr.Code != apperr.Invalid || appErr.Params["reason"] != tc.reason {
				t.Fatalf("expected reason %s, got %#v", tc.reason, e)
			}
		})
	}
}

func TestETag304(t *testing.T) {
	pkg := pluginZip(t, "test.one", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{indexPluginEntry("test.one", "1.0.0", pkg, nil)}), env.server.URL)
	b := NewBinding(env.s)
	base := time.Now()
	env.s.now = func() time.Time { return base }
	cat, e := b.Catalog(true)
	if e != nil || len(cat.Entries) != 1 {
		t.Fatal(e)
	}
	first := cat.FetchedAt
	base = base.Add(2 * time.Second)
	// second fetch gets 304 because the handler always sends the same ETag and
	// the client sends If-None-Match; the test server ignores it, so simulate:
	env.server.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("If-None-Match") == `"v1"` {
			w.WriteHeader(304)
			return
		}
		w.Header().Set("ETag", `"v1"`)
		w.Write(routes["/index.json"])
	})
	cat, e = b.Catalog(true)
	if e != nil || len(cat.Entries) != 1 {
		t.Fatal(e)
	}
	if cat.FetchedAt == first {
		t.Fatal("304 should still refresh FetchedAt")
	}
}

func TestGitHubReleaseErrors(t *testing.T) {
	pkg := pluginZip(t, "test.gherr", "1.0.0")
	for _, tc := range []struct {
		name    string
		release string
		code    apperr.Code
		reason  string
	}{
		{"no release", "", apperr.NotFound, ""},
		{"no zip asset", `{"tag_name":"v1.0.0","assets":[]}`, apperr.NotFound, ""},
		{"rate limited", "429", apperr.Network, "rate_limited"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, _ := ghSetup(t, tc.release, pkg)
			_, e := NewBinding(s).Resolve("https://github.com/o/r")
			var appErr *apperr.Error
			if !errors.As(e, &appErr) || appErr.Code != tc.code {
				t.Fatalf("expected %s, got %#v", tc.code, e)
			}
			if tc.reason != "" && appErr.Params["reason"] != tc.reason {
				t.Fatalf("expected reason %s, got %#v", tc.reason, e)
			}
		})
	}
}
