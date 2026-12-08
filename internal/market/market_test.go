package market

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"saffron/internal/store"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"
)

func TestDefaultIndexURL(t *testing.T) {
	if IndexURL != "https://saffron-project.github.io/saffron-plugins/index.json" {
		t.Fatalf("unexpected default index URL: %q", IndexURL)
	}
}

func zipBytes(t *testing.T, files map[string]string) []byte {
	t.Helper()
	buf := &bytes.Buffer{}
	zw := zip.NewWriter(buf)
	for name, content := range files {
		w, e := zw.Create(name)
		if e != nil {
			t.Fatal(e)
		}
		w.Write([]byte(content))
	}
	if e := zw.Close(); e != nil {
		t.Fatal(e)
	}
	return buf.Bytes()
}

func pluginZip(t *testing.T, id, version string) []byte {
	t.Helper()
	manifest := fmt.Sprintf(`{"id":%q,"name":"Test %s","version":%q,"apiVersion":1,"type":"feature","main":"main.js"}`, id, id, version)
	return zipBytes(t, map[string]string{"saffron-plugin.json": manifest, "main.js": "export default {}"})
}

func sha256of(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

type testEnv struct {
	s      *Service
	server *httptest.Server
	dir    string
}

// setup builds a plugin service and market service backed by a TLS test server.
// routes maps paths to raw response bodies; the index lives at /index.json.
func setup(t *testing.T, routes map[string][]byte) *testEnv {
	t.Helper()
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if body, ok := routes[r.URL.Path]; ok {
			if r.URL.Path == "/index.json" {
				w.Header().Set("ETag", `"v1"`)
			}
			w.Write(body)
			return
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(server.Close)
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
	os.Setenv("SAFFRON_MARKET_INDEX", server.URL+"/index.json")
	t.Cleanup(func() { os.Unsetenv("SAFFRON_MARKET_INDEX") })
	s, e := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), server.Client(), nil)
	if e != nil {
		t.Fatal(e)
	}
	return &testEnv{s, server, filepath.Join(dir, "config")}
}

func indexJSON(t *testing.T, plugins []map[string]any) []byte {
	t.Helper()
	raw, e := json.Marshal(map[string]any{"schema": 1, "generatedAt": time.Now().UTC().Format(time.RFC3339), "plugins": plugins})
	if e != nil {
		t.Fatal(e)
	}
	return raw
}

func indexPluginEntry(id, version string, pkg []byte, extra map[string]any) map[string]any {
	v := map[string]any{
		"version": version, "apiVersion": 1, "minAppVersion": "0.0.0",
		"url": "__SERVER__/pkg/" + id + "-" + version + ".zip", "sha256": sha256of(pkg), "size": len(pkg),
		"publishedAt": time.Now().UTC().Format(time.RFC3339),
	}
	for k, x := range extra {
		v[k] = x
	}
	return map[string]any{
		"id": id, "name": "Test", "author": "a", "description": "d", "type": "feature",
		"repository": "https://github.com/o/r", "official": false, "versions": []any{v},
	}
}

// withServer rewrites __SERVER__ placeholders inside the index JSON.
func withServer(raw []byte, server string) []byte {
	return []byte(strings.ReplaceAll(string(raw), "__SERVER__", server))
}

func TestCatalogInstallUpdateRoundTrip(t *testing.T) {
	pkg1 := pluginZip(t, "test.one", "1.0.0")
	pkg2 := pluginZip(t, "test.one", "1.1.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	entry := indexPluginEntry("test.one", "1.0.0", pkg1, nil)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry}), env.server.URL)
	routes["/pkg/test.one-1.0.0.zip"] = pkg1
	routes["/pkg/test.one-1.1.0.zip"] = pkg2
	b := NewBinding(env.s)
	cat, e := b.Catalog(true)
	if e != nil {
		t.Fatal(e)
	}
	if len(cat.Entries) != 1 || cat.Entries[0].State != "none" || cat.Stale {
		t.Fatalf("catalog %+v", cat)
	}
	info, e := b.Install("test.one")
	if e != nil {
		t.Fatal(e)
	}
	if info.Version != "1.0.0" || info.Origin.Kind != "community" {
		t.Fatalf("info %+v", info)
	}
	if _, e = os.Stat(filepath.Join(env.dir, "plugins", "test.one", "main.js")); e != nil {
		t.Fatal(e)
	}
	// staging cleaned up
	leftovers, _ := os.ReadDir(env.s.staging)
	if len(leftovers) != 0 {
		t.Fatal("staging not cleaned")
	}
	// publish 1.1.0: update appears
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{indexPluginEntry("test.one", "1.1.0", pkg2, nil)}), env.server.URL)
	res, e := b.CheckUpdates(false)
	if e != nil {
		t.Fatal(e)
	}
	if len(res.Updates) != 1 || res.Updates[0].To != "1.1.0" || !res.Updates[0].Notify {
		t.Fatalf("updates %+v", res.Updates)
	}
	// second check: notify deduped
	res, _ = b.CheckUpdates(false)
	if res.Updates[0].Notify {
		t.Fatal("notify not deduped")
	}
	// auto check within 24h is skipped
	res, _ = b.CheckUpdates(true)
	if !res.Skipped {
		t.Fatal("expected skip")
	}
	info, e = b.Update("test.one")
	if e != nil {
		t.Fatal(e)
	}
	if info.Version != "1.1.0" {
		t.Fatal(info.Version)
	}
	ups, _ := b.Updates()
	if len(ups) != 0 {
		t.Fatal("update should be cleared")
	}
}

func TestIndexEntryInvalidDropped(t *testing.T) {
	pkg := pluginZip(t, "test.ok", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	bad := indexPluginEntry("test.ok", "1.0.0", pkg, nil)
	bad["id"] = "INVALID ID"
	good := indexPluginEntry("test.ok", "1.0.0", pkg, nil)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{bad, good}), env.server.URL)
	cat, e := NewBinding(env.s).Catalog(true)
	if e != nil {
		t.Fatal(e)
	}
	if len(cat.Entries) != 1 {
		t.Fatal("invalid entry should be dropped")
	}
}

func TestUnknownSchemaRejected(t *testing.T) {
	routes := map[string][]byte{}
	env := setup(t, routes)
	routes["/index.json"] = []byte(`{"schema":99,"plugins":[]}`)
	_, e := NewBinding(env.s).Catalog(true)
	if apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
}

func TestStaleCacheOnRefreshFailure(t *testing.T) {
	pkg := pluginZip(t, "test.one", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{indexPluginEntry("test.one", "1.0.0", pkg, nil)}), env.server.URL)
	b := NewBinding(env.s)
	if _, e := b.Catalog(true); e != nil {
		t.Fatal(e)
	}
	delete(routes, "/index.json")
	cat, e := b.Catalog(true)
	if e != nil || !cat.Stale || len(cat.Entries) != 1 {
		t.Fatalf("expected stale cache, got %+v err %v", cat, e)
	}
}

func TestIndexInstallManifestContract(t *testing.T) {
	cases := []struct {
		name string
		pkg  func() []byte
	}{
		{"invalid manifest", func() []byte {
			return zipBytes(t, map[string]string{
				"saffron-plugin.json": `{"id":"test.one","name":"Test","version":"1.0.0","apiVersion":1,"type":"feature"}`,
			})
		}},
		{"id mismatch", func() []byte { return pluginZip(t, "test.other", "1.0.0") }},
		{"version mismatch", func() []byte { return pluginZip(t, "test.one", "1.0.1") }},
		{"minimum app mismatch", func() []byte {
			return zipBytes(t, map[string]string{
				"saffron-plugin.json": `{"id":"test.one","name":"Test","version":"1.0.0","apiVersion":1,"type":"feature","main":"main.js","minAppVersion":"0.1.0"}`,
				"main.js":             "export default {}",
			})
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pkg := tc.pkg()
			routes := map[string][]byte{}
			env := setup(t, routes)
			entry := indexPluginEntry("test.one", "1.0.0", pkg, nil)
			routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry}), env.server.URL)
			routes["/pkg/test.one-1.0.0.zip"] = pkg
			b := NewBinding(env.s)
			if _, e := b.Catalog(true); e != nil {
				t.Fatal(e)
			}
			_, e := b.Install("test.one")
			var appErr *apperr.Error
			if !errors.As(e, &appErr) || appErr.Code != apperr.Invalid || appErr.Params["reason"] != "manifest" {
				t.Fatalf("expected invalid manifest contract, got %#v", e)
			}
			if _, e = os.Stat(filepath.Join(env.dir, "plugins", "test.one")); !os.IsNotExist(e) {
				t.Fatal("nothing should be installed")
			}
		})
	}
}

func TestInstallFromVersionMetadataContract(t *testing.T) {
	cases := []struct {
		name     string
		manifest string
		indexAPI int
		indexMin string
	}{
		{"api mismatch", `{"id":"test.one","name":"Test","version":"1.0.0","apiVersion":1,"type":"feature","main":"main.js"}`, 2, "0.0.0"},
		{"minimum above app", `{"id":"test.one","name":"Test","version":"1.0.0","apiVersion":1,"type":"feature","main":"main.js","minAppVersion":"99.0.0"}`, 1, "99.0.0"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pkg := zipBytes(t, map[string]string{"saffron-plugin.json": tc.manifest, "main.js": "export default {}"})
			routes := map[string][]byte{"/pkg.zip": pkg}
			env := setup(t, routes)
			p := &indexPlugin{ID: "test.one", Official: true}
			v := &indexVersion{Version: "1.0.0", APIVersion: tc.indexAPI, MinAppVersion: tc.indexMin, URL: env.server.URL + "/pkg.zip", SHA256: sha256of(pkg), Size: int64(len(pkg))}
			_, e := env.s.installFromVersion(p, v)
			var appErr *apperr.Error
			if !errors.As(e, &appErr) || appErr.Code != apperr.Invalid || appErr.Params["reason"] != "manifest" {
				t.Fatalf("expected invalid manifest contract, got %#v", e)
			}
		})
	}
}

func TestChecksumMismatchRejected(t *testing.T) {
	pkg := pluginZip(t, "test.one", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	entry := indexPluginEntry("test.one", "1.0.0", pkg, nil)
	entry["versions"].([]any)[0].(map[string]any)["sha256"] = strings.Repeat("0", 64)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry}), env.server.URL)
	routes["/pkg/test.one-1.0.0.zip"] = pkg
	b := NewBinding(env.s)
	if _, e := b.Catalog(true); e != nil {
		t.Fatal(e)
	}
	if _, e := b.Install("test.one"); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
	if _, e := os.Stat(filepath.Join(env.dir, "plugins", "test.one")); !os.IsNotExist(e) {
		t.Fatal("nothing should be installed")
	}
}

func TestZipSlipRejected(t *testing.T) {
	for _, name := range []string{"../evil", "/abs", "..\\win", "a/../../b"} {
		buf := &bytes.Buffer{}
		zw := zip.NewWriter(buf)
		zw.Create("saffron-plugin.json")
		w, _ := zw.Create(name)
		w.Write([]byte("x"))
		zw.Close()
		dir := t.TempDir()
		zp := filepath.Join(dir, "p.zip")
		os.WriteFile(zp, buf.Bytes(), 0600)
		db, _ := store.Open(filepath.Join(dir, "db"))
		plugins, _ := plugin.New(db.DB, nil, filepath.Join(dir, "config"), "1.0.0", nil)
		s, e := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), nil, nil)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = s.unzipPackage(zp); apperr.CodeOf(e) != apperr.Invalid {
			t.Fatalf("%s should be rejected: %v", name, e)
		}
		db.DB.Close()
	}
}

func TestManifestNotAtRootRejected(t *testing.T) {
	z := zipBytes(t, map[string]string{"sub/saffron-plugin.json": "{}", "main.js": ""})
	dir := t.TempDir()
	zp := filepath.Join(dir, "p.zip")
	os.WriteFile(zp, z, 0600)
	db, _ := store.Open(filepath.Join(dir, "db"))
	defer db.DB.Close()
	plugins, _ := plugin.New(db.DB, nil, filepath.Join(dir, "config"), "1.0.0", nil)
	s, _ := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), nil, nil)
	if _, e := s.unzipPackage(zp); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
}

func TestIncompatibleVersions(t *testing.T) {
	pkg := pluginZip(t, "test.one", "2.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	// apiVersion 2 incompatible; minAppVersion above app incompatible
	v1 := map[string]any{"version": "2.0.0", "apiVersion": 2, "minAppVersion": "0.0.0", "url": env.server.URL + "/x.zip", "sha256": sha256of(pkg), "size": len(pkg), "publishedAt": time.Now().UTC().Format(time.RFC3339)}
	v2 := map[string]any{"version": "1.5.0", "apiVersion": 1, "minAppVersion": "9.9.9", "url": env.server.URL + "/x.zip", "sha256": sha256of(pkg), "size": len(pkg), "publishedAt": time.Now().UTC().Format(time.RFC3339)}
	entry := map[string]any{"id": "test.one", "name": "t", "author": "a", "description": "d", "type": "feature", "repository": "https://github.com/o/r", "official": true, "versions": []any{v1, v2}}
	routes["/index.json"] = indexJSON(t, []map[string]any{entry})
	cat, e := NewBinding(env.s).Catalog(true)
	if e != nil {
		t.Fatal(e)
	}
	if len(cat.Entries) != 1 || cat.Entries[0].State != "incompatible" || cat.Entries[0].Latest != nil {
		t.Fatalf("catalog %+v", cat.Entries)
	}
	b := NewBinding(env.s)
	if _, e = b.Install("test.one"); apperr.CodeOf(e) != apperr.Unsupported {
		t.Fatal(e)
	}
}

func TestBuiltinShadowed(t *testing.T) {
	pkg := pluginZip(t, "saffron.editor", "1.0.0")
	routes := map[string][]byte{}
	// custom setup with a builtin plugin
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if body, ok := routes[r.URL.Path]; ok {
			w.Write(body)
			return
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(server.Close)
	dir := t.TempDir()
	db, _ := store.Open(filepath.Join(dir, "db"))
	defer db.DB.Close()
	builtin := fstest.MapFS{"saffron.editor/saffron-plugin.json": {Data: []byte(`{"id":"saffron.editor","name":"e","version":"1.0.0","apiVersion":1,"type":"editor","main":"main.js","contributes":{"editor":{"name":"e"}}}`)}, "saffron.editor/main.js": {Data: []byte("x")}}
	plugins, e := plugin.New(db.DB, builtin, filepath.Join(dir, "config"), "1.0.0", nil)
	if e != nil {
		t.Fatal(e)
	}
	os.Setenv("SAFFRON_MARKET_INDEX", server.URL+"/index.json")
	defer os.Unsetenv("SAFFRON_MARKET_INDEX")
	s, _ := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), server.Client(), nil)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{indexPluginEntry("saffron.editor", "1.0.0", pkg, nil)}), server.URL)
	cat, e := NewBinding(s).Catalog(true)
	if e != nil {
		t.Fatal(e)
	}
	if len(cat.Entries) != 0 {
		t.Fatal("builtin shadowed entry should be hidden")
	}
}

func TestConcurrentSameIDInstallReturnsLocked(t *testing.T) {
	pkg := pluginZip(t, "test.lock", "1.0.0")
	var indexBody []byte
	entered := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/index.json":
			w.Write(indexBody)
		case "/pkg.zip":
			once.Do(func() { close(entered) })
			<-release
			w.Write(pkg)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	entry := indexPluginEntry("test.lock", "1.0.0", pkg, nil)
	entry["versions"].([]any)[0].(map[string]any)["url"] = "__SERVER__/pkg.zip"
	indexBody = withServer(indexJSON(t, []map[string]any{entry}), server.URL)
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
	os.Setenv("SAFFRON_MARKET_INDEX", server.URL+"/index.json")
	t.Cleanup(func() { os.Unsetenv("SAFFRON_MARKET_INDEX") })
	s, e := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), server.Client(), nil)
	if e != nil {
		t.Fatal(e)
	}
	b := NewBinding(s)
	if _, e = b.Catalog(true); e != nil {
		t.Fatal(e)
	}
	first := make(chan error, 1)
	go func() {
		_, err := b.Install("test.lock")
		first <- err
	}()
	<-entered
	if _, e = b.Install("test.lock"); apperr.CodeOf(e) != apperr.Locked {
		t.Fatalf("concurrent install should be locked, got %v", e)
	}
	close(release)
	if e = <-first; e != nil {
		t.Fatal(e)
	}
}

func TestFailedUpdateCheckDoesNotRefreshLastSuccess(t *testing.T) {
	pkg := pluginZip(t, "test.one", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{indexPluginEntry("test.one", "1.0.0", pkg, nil)}), env.server.URL)
	routes["/pkg/test.one-1.0.0.zip"] = pkg
	b := NewBinding(env.s)
	if _, e := b.Catalog(true); e != nil {
		t.Fatal(e)
	}
	if _, e := b.Install("test.one"); e != nil {
		t.Fatal(e)
	}
	base := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	env.s.now = func() time.Time { return base }
	res, e := b.CheckUpdates(false)
	if e != nil {
		t.Fatal(e)
	}
	firstSuccess := res.CheckedAt
	delete(routes, "/index.json")
	env.s.now = func() time.Time { return base.Add(25 * time.Hour) }
	if _, e = b.CheckUpdates(false); apperr.CodeOf(e) != apperr.Network {
		t.Fatalf("failed check should return network, got %v", e)
	}
	env.s.mu.Lock()
	got := env.s.state.LastSuccess
	env.s.mu.Unlock()
	if got != firstSuccess {
		t.Fatalf("failed check refreshed last success: before %s after %s", firstSuccess, got)
	}
}

func TestIndexValidationDropsOnlyInvalidEntriesAndVersions(t *testing.T) {
	pkg := pluginZip(t, "test.ok", "1.0.0")
	good := indexPluginEntry("test.ok", "1.0.0", pkg, nil)
	badAuthor := indexPluginEntry("test.bad-author", "1.0.0", pkg, nil)
	badAuthor["author"] = ""
	badRepo := indexPluginEntry("test.bad-repo", "1.0.0", pkg, nil)
	badRepo["repository"] = "http://github.com/o/r"
	badVersion := indexPluginEntry("test.bad-version", "1.0.0-01", pkg, nil)
	badType := indexPluginEntry("test.bad-type", "1.0.0", pkg, nil)
	badType["official"] = "false"
	raw := withServer(indexJSON(t, []map[string]any{good, badAuthor, badRepo, badVersion, badType}), "https://example.com")
	doc, e := parseIndex(raw, false)
	if e != nil {
		t.Fatal(e)
	}
	if len(doc.Plugins) != 1 || doc.Plugins[0].ID != "test.ok" {
		t.Fatalf("invalid entries should be dropped: %+v", doc.Plugins)
	}
	badSemver := indexPluginEntry("test.ok", "1.0.0-01", pkg, nil)
	goodSemver := indexPluginEntry("test.ok", "1.0.0", pkg, nil)
	entry := indexPluginEntry("test.ok", "1.0.0", pkg, nil)
	badVersionType := goodSemver["versions"].([]any)[0].(map[string]any)
	badVersionType = maps.Clone(badVersionType)
	badVersionType["size"] = "123"
	entry["versions"] = []any{badSemver["versions"].([]any)[0], badVersionType, goodSemver["versions"].([]any)[0]}
	raw = withServer(indexJSON(t, []map[string]any{entry}), "https://example.com")
	doc, e = parseIndex(raw, false)
	if e != nil {
		t.Fatal(e)
	}
	if len(doc.Plugins) != 1 || len(doc.Plugins[0].Versions) != 1 || doc.Plugins[0].Versions[0].Version != "1.0.0" {
		t.Fatalf("invalid versions should be dropped individually: %+v", doc.Plugins)
	}
}

func TestDevelopmentAppVersionSatisfiesMinimum(t *testing.T) {
	pkg := pluginZip(t, "test.dev", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	entry := indexPluginEntry("test.dev", "1.0.0", pkg, map[string]any{"minAppVersion": "99.0.0"})
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry}), env.server.URL)
	env.s.appVersion = "0.0.0-dev"
	cat, e := NewBinding(env.s).Catalog(true)
	if e != nil {
		t.Fatal(e)
	}
	if len(cat.Entries) != 1 || cat.Entries[0].Latest == nil {
		t.Fatalf("development app should be compatible: %+v", cat.Entries)
	}
}

func TestReadmeCachePrunedAfterUpdateCheck(t *testing.T) {
	readme := []byte("# hello")
	pkg := pluginZip(t, "test.rm", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	entry := indexPluginEntry("test.rm", "1.0.0", pkg, map[string]any{"readme": map[string]any{"url": "__SERVER__/readme.md", "sha256": sha256of(readme), "size": len(readme)}})
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry}), env.server.URL)
	routes["/readme.md"] = readme
	b := NewBinding(env.s)
	if _, e := b.Catalog(true); e != nil {
		t.Fatal(e)
	}
	cacheDir := filepath.Join(env.dir, "market", "readme")
	if e := os.MkdirAll(cacheDir, 0700); e != nil {
		t.Fatal(e)
	}
	keep := filepath.Join(cacheDir, "test.rm@1.0.0.md")
	remove := filepath.Join(cacheDir, "test.rm@0.9.0.md")
	os.WriteFile(keep, readme, 0600)
	os.WriteFile(remove, readme, 0600)
	if _, e := b.CheckUpdates(false); e != nil {
		t.Fatal(e)
	}
	if _, e := os.Stat(keep); e != nil {
		t.Fatal("current readme cache should be kept")
	}
	if _, e := os.Stat(remove); !os.IsNotExist(e) {
		t.Fatal("obsolete readme cache should be removed")
	}
}

func unzipTestService(t *testing.T) (*Service, string) {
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
	s, e := New(plugins, "1.0.0", 1, filepath.Join(dir, "config"), nil, nil)
	if e != nil {
		t.Fatal(e)
	}
	return s, dir
}

func writeZipFile(t *testing.T, path string, write func(*zip.Writer)) {
	t.Helper()
	f, e := os.Create(path)
	if e != nil {
		t.Fatal(e)
	}
	zw := zip.NewWriter(f)
	write(zw)
	if e = zw.Close(); e != nil {
		t.Fatal(e)
	}
	if e = f.Close(); e != nil {
		t.Fatal(e)
	}
}

func TestZipRejectsSymlinkAndFileCount(t *testing.T) {
	s, _ := unzipTestService(t)
	dir := t.TempDir()
	symlinkZip := filepath.Join(dir, "symlink.zip")
	writeZipFile(t, symlinkZip, func(zw *zip.Writer) {
		m, _ := zw.Create("saffron-plugin.json")
		m.Write([]byte(`{}`))
		h := &zip.FileHeader{Name: "link", Method: zip.Store}
		h.SetMode(os.ModeSymlink | 0777)
		w, e := zw.CreateHeader(h)
		if e != nil {
			t.Fatal(e)
		}
		w.Write([]byte("/tmp"))
	})
	if _, e := s.unzipPackage(symlinkZip); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatalf("symlink should be rejected: %v", e)
	}

	countZip := filepath.Join(dir, "count.zip")
	writeZipFile(t, countZip, func(zw *zip.Writer) {
		m, _ := zw.Create("saffron-plugin.json")
		m.Write([]byte(`{}`))
		for i := 0; i < 5000; i++ {
			w, e := zw.Create(fmt.Sprintf("f%d", i))
			if e != nil {
				t.Fatal(e)
			}
			w.Write([]byte{})
		}
	})
	_, e := s.unzipPackage(countZip)
	var appErr *apperr.Error
	if !errors.As(e, &appErr) || appErr.Params["limitFiles"] != 5000 {
		t.Fatalf("file count should be rejected with limit param: %#v", e)
	}
}

func TestZipAcceptsExplicitDirectoryEntries(t *testing.T) {
	s, _ := unzipTestService(t)
	dir := t.TempDir()
	zp := filepath.Join(dir, "dirs.zip")
	writeZipFile(t, zp, func(zw *zip.Writer) {
		h := &zip.FileHeader{Name: "assets/", Method: zip.Store}
		h.SetMode(os.ModeDir | 0755)
		if _, e := zw.CreateHeader(h); e != nil {
			t.Fatal(e)
		}
		m, _ := zw.Create("saffron-plugin.json")
		m.Write([]byte(`{}`))
		f, _ := zw.Create("assets/file.txt")
		f.Write([]byte("x"))
	})
	out, e := s.unzipPackage(zp)
	if e != nil {
		t.Fatal(e)
	}
	defer os.RemoveAll(out)
	if st, e := os.Stat(filepath.Join(out, "assets")); e != nil || !st.IsDir() {
		t.Fatal("explicit directory entry missing")
	}
}

func TestZipActualDecompressedSizeLimit(t *testing.T) {
	if testing.Short() {
		t.Skip("large zip test")
	}
	s, _ := unzipTestService(t)
	dir := t.TempDir()
	zp := filepath.Join(dir, "large.zip")
	writeZipFile(t, zp, func(zw *zip.Writer) {
		m, _ := zw.Create("saffron-plugin.json")
		m.Write([]byte(`{}`))
		w, e := zw.Create("big.bin")
		if e != nil {
			t.Fatal(e)
		}
		chunk := make([]byte, 1024*1024)
		for i := 0; i < 201; i++ {
			if _, e = w.Write(chunk); e != nil {
				t.Fatal(e)
			}
		}
	})
	_, e := s.unzipPackage(zp)
	var appErr *apperr.Error
	if !errors.As(e, &appErr) || appErr.Params["limitMB"] != int64(200) && appErr.Params["limitMB"] != 200 {
		t.Fatalf("decompressed size should be rejected with 200 MB limit: %#v", e)
	}
}

func TestGitHubURLUpdateRoundTrip(t *testing.T) {
	pkg1 := pluginZip(t, "test.ghupdate", "1.0.0")
	pkg2 := pluginZip(t, "test.ghupdate", "1.1.0")
	release := `{"tag_name":"v1.0.0","assets":[{"name":"p.zip","browser_download_url":"__SERVER__/asset1.zip","content_type":"application/zip"}]}`
	s, _ := ghSetupDynamic(t, func() string { return release }, map[string][]byte{"/asset1.zip": pkg1, "/asset2.zip": pkg2})
	b := NewBinding(s)
	pv, e := b.Resolve("https://github.com/o/r")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = b.InstallPreview(pv.Token); e != nil {
		t.Fatal(e)
	}
	release = `{"tag_name":"v1.1.0","assets":[{"name":"p.zip","browser_download_url":"__SERVER__/asset2.zip","content_type":"application/zip"}]}`
	res, e := b.CheckUpdates(false)
	if e != nil {
		t.Fatal(e)
	}
	if len(res.Updates) != 1 || res.Updates[0].To != "1.1.0" {
		t.Fatalf("updates %+v", res.Updates)
	}
	info, e := b.Update("test.ghupdate")
	if e != nil {
		t.Fatal(e)
	}
	if info.Version != "1.1.0" {
		t.Fatalf("version %s", info.Version)
	}
	ups, e := b.Updates()
	if e != nil || len(ups) != 0 {
		t.Fatalf("updates should be cleared: %+v %v", ups, e)
	}
}

func TestDirectLinkAndFolderDoNotUpdate(t *testing.T) {
	pkg := pluginZip(t, "test.direct-no-update", "1.0.0")
	s, server := ghSetup(t, "", pkg)
	b := NewBinding(s)
	pv, e := b.Resolve(server + "/asset.zip")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = b.InstallPreview(pv.Token); e != nil {
		t.Fatal(e)
	}
	res, e := b.CheckUpdates(false)
	if e != nil {
		t.Fatal(e)
	}
	if len(res.Updates) != 0 {
		t.Fatalf("direct link should not be checked: %+v", res.Updates)
	}
	if _, e = b.Update("test.direct-no-update"); apperr.CodeOf(e) != apperr.Unsupported {
		t.Fatalf("direct link update should be unsupported: %v", e)
	}

	// A folder-origin plugin is ignored by update checks too.
	src := t.TempDir()
	if e = os.Mkdir(filepath.Join(src, "dist"), 0755); e != nil {
		t.Fatal(e)
	}
	manifest := `{"id":"test.folder","name":"Folder","version":"1.0.0","apiVersion":1,"type":"feature","main":"dist/main.js"}`
	os.WriteFile(filepath.Join(src, "saffron-plugin.json"), []byte(manifest), 0644)
	os.WriteFile(filepath.Join(src, "dist", "main.js"), []byte("export default {}"), 0644)
	if _, e = plugin.NewBinding(s.plugins).InstallFromDir(src); e != nil {
		t.Fatal(e)
	}
	res, e = b.CheckUpdates(false)
	if e != nil || len(res.Updates) != 0 {
		t.Fatalf("folder plugin should not be checked: %+v %v", res.Updates, e)
	}
}

func TestOriginReclassificationAndIndexRemoval(t *testing.T) {
	pkg := pluginZip(t, "test.origin", "1.0.0")
	routes := map[string][]byte{}
	env := setup(t, routes)
	entry := indexPluginEntry("test.origin", "1.0.0", pkg, nil)
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry}), env.server.URL)
	routes["/pkg/test.origin-1.0.0.zip"] = pkg
	b := NewBinding(env.s)
	if _, e := b.Catalog(true); e != nil {
		t.Fatal(e)
	}
	if _, e := b.Install("test.origin"); e != nil {
		t.Fatal(e)
	}
	entry["official"] = true
	routes["/index.json"] = withServer(indexJSON(t, []map[string]any{entry}), env.server.URL)
	if _, e := b.CheckUpdates(false); e != nil {
		t.Fatal(e)
	}
	list, e := plugin.NewBinding(env.s.plugins).List()
	if e != nil {
		t.Fatal(e)
	}
	for _, info := range list {
		if info.ID == "test.origin" && info.Origin.Kind != "official" {
			t.Fatalf("origin was not reclassified: %+v", info.Origin)
		}
	}
	routes["/index.json"] = indexJSON(t, []map[string]any{})
	res, e := b.CheckUpdates(false)
	if e != nil {
		t.Fatal(e)
	}
	if len(res.Updates) != 0 {
		t.Fatalf("removed plugin should not update: %+v", res.Updates)
	}
}

func TestStartupCleansStaging(t *testing.T) {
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
	config := filepath.Join(dir, "config")
	staging := filepath.Join(config, "market", "staging")
	if e = os.MkdirAll(filepath.Join(staging, "leftover"), 0700); e != nil {
		t.Fatal(e)
	}
	os.WriteFile(filepath.Join(staging, "old.zip"), []byte("x"), 0600)
	if _, e = New(plugins, "1.0.0", 1, config, nil, nil); e != nil {
		t.Fatal(e)
	}
	entries, e := os.ReadDir(staging)
	if e != nil {
		t.Fatal(e)
	}
	if len(entries) != 0 {
		t.Fatalf("staging leftovers remained: %+v", entries)
	}
}
