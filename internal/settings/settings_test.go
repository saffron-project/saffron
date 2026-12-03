package settings

import (
	"encoding/json"
	"path/filepath"
	"saffron/internal/store"
	"testing"
)

func TestSettings(t *testing.T) {
	db, e := store.Open(filepath.Join(t.TempDir(), "db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	events := 0
	b := NewBinding(New(db.DB, func(string, any) { events++ }))
	m, e := b.GetAll("core")
	if e != nil || string(m["theme"]) != `"system"` {
		t.Fatal(m, e)
	}
	if e = b.Set("core", "statusBar.visible", json.RawMessage(`"bad"`)); e == nil {
		t.Fatal("accepted type")
	}
	if e = b.Set("core", "statusBar.visible", json.RawMessage(`false`)); e != nil {
		t.Fatal(e)
	}
	if e = b.Reset("core", "statusBar.visible"); e != nil {
		t.Fatal(e)
	}
	m, _ = b.GetAll("core")
	if string(m["statusBar.visible"]) != "true" || events != 2 {
		t.Fatal(m, events)
	}
}
