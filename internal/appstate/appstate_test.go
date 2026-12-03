package appstate

import (
	"encoding/json"
	"path/filepath"
	"saffron/internal/store"
	"testing"
)

func TestState(t *testing.T) {
	db, e := store.Open(filepath.Join(t.TempDir(), "db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	b := NewBinding(New(db.DB))
	v, e := b.Get("layout")
	if e != nil || string(v) != "null" {
		t.Fatal(string(v), e)
	}
	if e = b.Set("layout", json.RawMessage(`{"width":200}`)); e != nil {
		t.Fatal(e)
	}
	v, e = b.Get("layout")
	if e != nil || string(v) != `{"width":200}` {
		t.Fatal(string(v), e)
	}
	if e = b.Set("other", json.RawMessage(`1`)); e == nil {
		t.Fatal("unknown accepted")
	}
}
