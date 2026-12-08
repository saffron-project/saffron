package market

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"saffron/internal/store"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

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


