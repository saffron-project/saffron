package plugin

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/store"
	"strings"
	"testing"
	"testing/fstest"
)

func manifestJSON(id, typ string) []byte {
	c := `{}`
	main := `,"main":"dist/main.js"`
	if typ == "editor" {
		c = `{"editor":{"name":"Editor"}}`
	}
	if typ == "theme" {
		main = ""
		c = `{"themes":[{"id":"light","name":"Light","kind":"light","css":"dist/theme.css"}]}`
	}
	return []byte(fmt.Sprintf(`{"id":%q,"name":"Test","version":"1.0.0","apiVersion":1,"type":%q%s,"contributes":%s}`, id, typ, main, c))
}
func setup(t *testing.T) (*Binding, string) {
	t.Helper()
	dir := t.TempDir()
	db, e := store.Open(filepath.Join(dir, "db"))
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { db.DB.Close() })
	built := fstest.MapFS{"editor/saffron-plugin.json": {Data: manifestJSON("saffron.editor", "editor")}, "editor/dist/main.js": {Data: []byte("export default {}")}, "broken/saffron-plugin.json": {Data: []byte("invalid")}}
	s, e := New(db.DB, built, dir, "1.0.0", nil)
	if e != nil {
		t.Fatal(e)
	}
	return NewBinding(s), dir
}
func source(t *testing.T, id string) string {
	p := t.TempDir()
	os.Mkdir(filepath.Join(p, "dist"), 0755)
	os.WriteFile(filepath.Join(p, "saffron-plugin.json"), manifestJSON(id, "feature"), 0644)
	os.WriteFile(filepath.Join(p, "dist", "main.js"), []byte("export default {}"), 0644)
	return p
}
func TestLifecycleAndResources(t *testing.T) {
	b, dir := setup(t)
	if e := b.SetEnabled("saffron.editor", false); apperr.CodeOf(e) != apperr.Locked {
		t.Fatal(e)
	}
	list, e := b.List()
	if e != nil || len(list) != 2 {
		t.Fatal(list, e)
	}
	for _, i := range list {
		if i.ID == "broken" && (i.Enabled || i.Error == "" || string(i.Manifest) != "null") {
			t.Fatal(i)
		}
	}
	src := source(t, "test.feature")
	if _, e = b.InstallFromDir(src); e != nil {
		t.Fatal(e)
	}
	if e = b.StorageSet("test.feature", "x", json.RawMessage(`{"a":1}`)); e != nil {
		t.Fatal(e)
	}
	for _, v := range []string{"null", "invalid"} {
		if e = b.StorageSet("test.feature", "x", json.RawMessage(v)); apperr.CodeOf(e) != apperr.Invalid {
			t.Fatal(e)
		}
	}
	if _, e = b.StorageGet("missing.plugin", "x"); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
	h := b.s.Handler()
	r := httptest.NewRecorder()
	h.ServeHTTP(r, httptest.NewRequest("GET", "/plugins/test.feature/dist/main.js", nil))
	if r.Code != 200 || r.Header().Get("Content-Type") != "text/javascript" || r.Header().Get("Cache-Control") != "no-store" {
		t.Fatal(r)
	}
	outside := t.TempDir()
	os.WriteFile(filepath.Join(outside, "secret.js"), []byte("secret"), 0644)
	os.Symlink(outside, filepath.Join(dir, "plugins", "test.feature", "escape"))
	for _, p := range []string{"/plugins/test.feature/escape/secret.js", "/plugins/test.feature/%2e%2e/secret.js", "/plugins/test.feature/dist%2f..%2fsecret.js"} {
		r = httptest.NewRecorder()
		h.ServeHTTP(r, httptest.NewRequest("GET", p, nil))
		if r.Code != 404 {
			t.Fatal(p, r.Code)
		}
	}
	os.Remove(filepath.Join(dir, "plugins", "test.feature", "escape"))
	if e = b.Uninstall("test.feature"); e != nil {
		t.Fatal(e)
	}
	if _, e = b.StorageGet("test.feature", "x"); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
	if _, e = b.InstallFromDir(src); e != nil {
		t.Fatal(e)
	}
	v, e := b.StorageGet("test.feature", "x")
	if e != nil || string(v) != `{"a":1}` {
		t.Fatal(string(v), e)
	}
	os.Symlink(outside, filepath.Join(src, "link"))
	if _, e = b.InstallFromDir(src); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
	if _, e = os.Stat(filepath.Join(dir, "plugins", "test.feature", "dist", "main.js")); e != nil {
		t.Fatal(e)
	}
}
func TestRecovery(t *testing.T) {
	b, dir := setup(t)
	src := source(t, "test.recover")
	if _, e := b.InstallFromDir(src); e != nil {
		t.Fatal(e)
	}
	p := filepath.Join(dir, "plugins", "test.recover")
	os.Rename(p, p+".backup")
	os.Mkdir(p+".installing", 0755)
	s, e := New(b.s.db, b.s.builtin, dir, "1.0.0", nil)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = os.Stat(p); e != nil {
		t.Fatal(e)
	}
	if _, e = os.Stat(p + ".installing"); !os.IsNotExist(e) {
		t.Fatal(e)
	}
	if _, e = NewBinding(s).List(); e != nil {
		t.Fatal(e)
	}
}
func TestScanIgnoresDuplicatePluginID(t *testing.T) {
	b, dir := setup(t)
	copyDir := filepath.Join(dir, "plugins", "saffron.editor")
	if e := os.MkdirAll(copyDir, 0755); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(copyDir, "saffron-plugin.json"), manifestJSON("saffron.editor", "editor"), 0644); e != nil {
		t.Fatal(e)
	}
	s, e := New(b.s.db, b.s.builtin, dir, "1.0.0", nil)
	if e != nil {
		t.Fatal(e)
	}
	list, e := NewBinding(s).List()
	if e != nil || len(list) != 2 {
		t.Fatal(list, e)
	}
	for _, i := range list {
		if i.ID == "saffron.editor" && (!i.Enabled || i.Error != "" || i.Source != "builtin") {
			t.Fatal(i)
		}
	}
}
func TestManifestRejectsMismatch(t *testing.T) {
	for _, s := range []string{`{"id":"test.x","name":"x","version":"1.0.0","apiVersion":1,"type":"feature","main":"../escape"}`, `{"id":"test.x","name":"x","version":"1.0.0","apiVersion":1,"type":"editor","main":"x.js"}`, `{"id":"test.x","name":"x","version":"1.0.0","apiVersion":1,"type":"feature","main":"x.js","contributes":{"panels":[{"id":"dialog","title":"x","icon":"reicon:x"}]}}`} {
		if _, e := validate([]byte(s)); e == nil {
			t.Fatal(s)
		}
	}
}

func TestInstallDatabaseFailureRestoresPreviousFiles(t *testing.T) {
	b, dir := setup(t)
	src := source(t, "test.rollback")
	if _, e := b.InstallFromDir(src); e != nil {
		t.Fatal(e)
	}
	manifestPath := filepath.Join(src, "saffron-plugin.json")
	raw, e := os.ReadFile(manifestPath)
	if e != nil {
		t.Fatal(e)
	}
	upgraded := []byte(strings.Replace(string(raw), `"version":"1.0.0"`, `"version":"1.1.0"`, 1))
	if e = os.WriteFile(manifestPath, upgraded, 0644); e != nil {
		t.Fatal(e)
	}
	if e = b.s.db.Close(); e != nil {
		t.Fatal(e)
	}
	if _, e = b.InstallFromDir(src); e == nil {
		t.Fatal("closed database should make install fail")
	}
	installed, e := os.ReadFile(filepath.Join(dir, "plugins", "test.rollback", "saffron-plugin.json"))
	if e != nil {
		t.Fatal(e)
	}
	if !strings.Contains(string(installed), `"version":"1.0.0"`) || strings.Contains(string(installed), "1.1.0") {
		t.Fatalf("previous manifest was not restored: %s", installed)
	}
	for _, suffix := range []string{".backup", ".failed", ".installing"} {
		if _, e = os.Stat(filepath.Join(dir, "plugins", "test.rollback"+suffix)); !os.IsNotExist(e) {
			t.Fatalf("rollback leftover %s: %v", suffix, e)
		}
	}
}

func TestValidatePublishTargetSetup(t *testing.T) {
	valid := []byte(`{"id":"saffron.test","name":"Test","version":"1.0.0","apiVersion":1,"type":"publish","main":"dist/main.js","contributes":{"publishTargets":[{"id":"copy","name":"Copy","mode":"copy","needsAccount":false,"setup":[{"key":"url","title":"网页 URL","type":"string","default":""}]}]}}`)
	if e := ValidateManifest(valid); e != nil {
		t.Fatal(e)
	}
	for _, setup := range []string{
		`[{"key":"url","title":"网页 URL","type":"number","default":""}]`,
		`[{"key":"url","title":"网页 URL","type":"string"}]`,
		`[{"key":1,"title":"网页 URL","type":"string","default":""}]`,
		`[{"key":"url","title":1,"type":"string","default":""}]`,
		`[{"key":"__proto__","title":"t","type":"string","default":""}]`,
		`[{"key":"prototype","title":"t","type":"string","default":""}]`,
		`[{"key":"constructor","title":"t","type":"string","default":""}]`,
		`[{"key":"$cb","title":"t","type":"string","default":""}]`,
		`[{"key":"url","title":"网页 URL","type":"string","default":"","placeholder":1}]`,
		`[{"key":"url","title":"网页 URL","type":"string","default":""},{"key":"url","title":"网页 URL","type":"string","default":""}]`,
		`null`,
		`"url"`,
	} {
		raw := `{"id":"saffron.test","name":"Test","version":"1.0.0","apiVersion":1,"type":"publish","main":"dist/main.js","contributes":{"publishTargets":[{"id":"copy","name":"Copy","mode":"copy","needsAccount":false,"setup":` + setup + `}]}}`
		if e := ValidateManifest([]byte(raw)); e == nil {
			t.Fatalf("expected invalid manifest for setup %s", setup)
		}
	}
	for _, key := range []string{`url`, `__proto__`, `prototype`, `constructor`, `$cb`} {
		raw := `{"id":"saffron.test","name":"Test","version":"1.0.0","apiVersion":1,"type":"publish","main":"dist/main.js","contributes":{"publishTargets":[{"id":"copy","name":"Copy","mode":"copy","needsAccount":false,"setup":[{"key":"url","title":"网页 URL","type":"string","default":""}],"options":[{"key":"` + key + `","default":"x","choices":[{"value":"x","label":"X"}]}]}]}}`
		if key != "url" {
			raw = `{"id":"saffron.test","name":"Test","version":"1.0.0","apiVersion":1,"type":"publish","main":"dist/main.js","contributes":{"publishTargets":[{"id":"copy","name":"Copy","mode":"copy","needsAccount":false,"options":[{"key":"` + key + `","default":"x","choices":[{"value":"x","label":"X"}]}]}]}}`
		}
		if e := ValidateManifest([]byte(raw)); e == nil {
			t.Fatalf("expected invalid manifest for option key %s", key)
		}
	}
}
