package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"sync"
	"testing"
	"time"
)

func TestStoreConcurrentKV(t *testing.T) {
	p := filepath.Join(t.TempDir(), "db")
	r, e := Open(p)
	if e != nil {
		t.Fatal(e)
	}
	defer r.DB.Close()
	k := r.DB.KV("settings")
	ctx := context.Background()
	var wg sync.WaitGroup
	for i := 0; i < 30; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if e := k.Set(ctx, "core", "k", json.RawMessage(`{"x":1}`)); e != nil {
				t.Error(e)
			}
			if _, _, e := k.Get(ctx, "core", "k"); e != nil {
				t.Error(e)
			}
		}()
	}
	wg.Wait()
	if e := k.Set(ctx, "core", "k", json.RawMessage(`no`)); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
	m, e := k.All(ctx, "core")
	if e != nil || len(m) != 1 {
		t.Fatal(m, e)
	}
	if e = k.Delete(ctx, "core", "k"); e != nil {
		t.Fatal(e)
	}
}
func TestCorruptionAndNewerVersion(t *testing.T) {
	p := filepath.Join(t.TempDir(), "db")
	os.WriteFile(p, []byte("not a database"), 0600)
	r, e := Open(p)
	if e != nil || !r.Reset {
		t.Fatal(r, e)
	}
	r.DB.Close()
	if _, e = os.Stat(r.BackupPath); e != nil {
		t.Fatal(e)
	}
	d, _ := sql.Open("sqlite", p)
	d.Exec("PRAGMA user_version=99")
	d.Close()
	before, _ := os.ReadFile(p)
	_, e = Open(p)
	if apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
	after, _ := os.ReadFile(p)
	if string(before) != string(after) {
		t.Fatal("newer database changed")
	}
}

func TestReopenMigratedDatabase(t *testing.T) {
	p := filepath.Join(t.TempDir(), "db")
	r, e := Open(p)
	if e != nil {
		t.Fatal(e)
	}
	if e = r.DB.Close(); e != nil {
		t.Fatal(e)
	}
	r, e = Open(p)
	if e != nil {
		t.Fatal(e)
	}
	defer r.DB.Close()
	if r.Reset {
		t.Fatal("migrated database was reset")
	}
}

func TestPluginOrdering(t *testing.T) {
	r, e := Open(filepath.Join(t.TempDir(), "db"))
	if e != nil {
		t.Fatal(e)
	}
	defer r.DB.Close()
	ctx := context.Background()
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, p := range []PluginRow{{ID: "later", Source: "user", Origin: "folder", Version: "1", InstalledAt: base.Add(time.Millisecond)}, {ID: "first", Source: "user", Origin: "folder", Version: "1", InstalledAt: base}} {
		if e = r.DB.PluginUpsert(ctx, p); e != nil {
			t.Fatal(e)
		}
	}
	rows, e := r.DB.PluginList(ctx)
	if e != nil || rows[0].ID != "first" {
		t.Fatal(rows, e)
	}
}

func TestNewerWALUntouched(t *testing.T) {
	p := filepath.Join(t.TempDir(), "db")
	r, e := Open(p)
	if e != nil {
		t.Fatal(e)
	}
	defer r.DB.Close()
	if _, e = r.DB.db.Exec("PRAGMA user_version=50"); e != nil {
		t.Fatal(e)
	}
	saved := map[string][]byte{}
	for _, tail := range []string{"", "-wal", "-shm"} {
		saved[tail], e = os.ReadFile(p + tail)
		if e != nil {
			t.Fatal(e)
		}
	}
	if _, e = Open(p); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
	for tail, before := range saved {
		after, e := os.ReadFile(p + tail)
		if e != nil || string(after) != string(before) {
			t.Fatal("newer side file touched", tail, e)
		}
	}
}
