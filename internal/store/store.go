package store

import (
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	sqlite "modernc.org/sqlite"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"time"
)

//go:embed migrations/*.sql
var migrations embed.FS

type DB struct{ db *sql.DB }
type OpenResult struct {
	DB         *DB
	Reset      bool
	BackupPath string
}

func Open(path string) (OpenResult, error) {
	var out OpenResult
	if e := os.MkdirAll(filepath.Dir(path), 0700); e != nil {
		return out, apperr.File(e)
	}
	future, e := preflightVersion(path)
	if e != nil {
		return out, e
	}
	if future > 1 {
		return out, newerVersion()
	}
	d, e := sql.Open("sqlite", path)
	if e != nil {
		return out, apperr.File(e)
	}
	d.SetMaxOpenConns(1)
	var version int
	e = d.QueryRow("PRAGMA user_version").Scan(&version)
	if e == nil && version > 1 {
		d.Close()
		return out, newerVersion()
	}
	var check string
	if e == nil {
		e = d.QueryRow("PRAGMA quick_check").Scan(&check)
		if e == nil && check != "ok" {
			e = fmt.Errorf("quick_check: %s", check)
		}
	}
	if e != nil {
		var se *sqlite.Error
		corrupt := (errors.As(e, &se) && (se.Code()&255 == 11 || se.Code()&255 == 26)) || (check != "" && check != "ok")
		d.Close()
		if !corrupt {
			return out, apperr.File(e)
		}
		suffix := ".corrupt-" + time.Now().UTC().Format("20060102T150405.000000000")
		for _, tail := range []string{"", "-wal", "-shm"} {
			if _, e := os.Stat(path + tail); os.IsNotExist(e) {
				continue
			}
			if e := os.Rename(path+tail, path+tail+suffix); e != nil {
				return out, apperr.File(e)
			}
		}
		out, e = Open(path)
		out.Reset = true
		out.BackupPath = path + suffix
		return out, e
	}
	for _, q := range []string{"PRAGMA journal_mode=WAL", "PRAGMA synchronous=NORMAL", "PRAGMA foreign_keys=ON", "PRAGMA busy_timeout=5000"} {
		if _, e = d.Exec(q); e != nil {
			d.Close()
			return out, apperr.File(e)
		}
	}
	db := &DB{d}
	if version == 0 {
		b, _ := migrations.ReadFile("migrations/0001_init.sql")
		e = db.Tx(context.Background(), func(tx *sql.Tx) error {
			if _, e := tx.Exec(string(b)); e != nil {
				return e
			}
			_, e := tx.Exec("PRAGMA user_version=1")
			return e
		})
		if e != nil {
			d.Close()
			return out, apperr.File(e)
		}
	}
	out.DB = db
	return out, nil
}
func (d *DB) Close() error { return d.db.Close() }
func (d *DB) Tx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, e := d.db.BeginTx(ctx, nil)
	if e != nil {
		return apperr.File(e)
	}
	defer tx.Rollback()
	if e = fn(tx); e != nil {
		return e
	}
	return apperr.File(tx.Commit())
}

type KV struct {
	db           *DB
	table, scope string
}

func (d *DB) KV(t string) *KV {
	c := "scope"
	switch t {
	case "app_state":
		c = ""
	case "plugin_storage":
		c = "plugin_id"
	case "settings":
	default:
		panic("invalid KV table")
	}
	return &KV{d, t, c}
}
func (k *KV) where(scope, key string) (string, []any) {
	if k.scope == "" {
		return "key=?", []any{key}
	}
	return k.scope + "=? AND key=?", []any{scope, key}
}
func (k *KV) Get(ctx context.Context, scope, key string) (json.RawMessage, bool, error) {
	w, a := k.where(scope, key)
	var v string
	e := k.db.db.QueryRowContext(ctx, "SELECT value FROM "+k.table+" WHERE "+w, a...).Scan(&v)
	if e == sql.ErrNoRows {
		return nil, false, nil
	}
	return json.RawMessage(v), e == nil, apperr.File(e)
}
func (k *KV) All(ctx context.Context, scope string) (map[string]json.RawMessage, error) {
	q := "SELECT key,value FROM " + k.table
	var a []any
	if k.scope != "" {
		q += " WHERE " + k.scope + "=?"
		a = []any{scope}
	}
	rows, e := k.db.db.QueryContext(ctx, q, a...)
	if e != nil {
		return nil, apperr.File(e)
	}
	defer rows.Close()
	out := map[string]json.RawMessage{}
	for rows.Next() {
		var key, v string
		if e := rows.Scan(&key, &v); e != nil {
			return nil, apperr.File(e)
		}
		out[key] = json.RawMessage(v)
	}
	return out, apperr.File(rows.Err())
}
func (k *KV) Set(ctx context.Context, scope, key string, v json.RawMessage) error {
	if !json.Valid(v) {
		return apperr.New(apperr.Invalid, "invalid JSON")
	}
	q := "INSERT INTO " + k.table + "(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
	a := []any{key, string(v)}
	if k.scope != "" {
		q = "INSERT INTO " + k.table + "(" + k.scope + ",key,value) VALUES(?,?,?) ON CONFLICT(" + k.scope + ",key) DO UPDATE SET value=excluded.value"
		a = []any{scope, key, string(v)}
	}
	_, e := k.db.db.ExecContext(ctx, q, a...)
	return apperr.File(e)
}
func (k *KV) Delete(ctx context.Context, scope, key string) error {
	w, a := k.where(scope, key)
	_, e := k.db.db.ExecContext(ctx, "DELETE FROM "+k.table+" WHERE "+w, a...)
	return apperr.File(e)
}

type PluginRow struct {
	ID, Version, Source string
	Enabled             bool
	InstalledAt         time.Time
}

func (d *DB) PluginList(ctx context.Context) ([]PluginRow, error) {
	r, e := d.db.QueryContext(ctx, "SELECT id,version,source,enabled,installed_at FROM plugins ORDER BY installed_at,id")
	if e != nil {
		return nil, apperr.File(e)
	}
	defer r.Close()
	out := []PluginRow{}
	for r.Next() {
		var p PluginRow
		var t string
		if e := r.Scan(&p.ID, &p.Version, &p.Source, &p.Enabled, &t); e != nil {
			return nil, apperr.File(e)
		}
		p.InstalledAt, e = time.Parse(time.RFC3339Nano, t)
		if e != nil {
			return nil, apperr.File(e)
		}
		out = append(out, p)
	}
	return out, apperr.File(r.Err())
}
func (d *DB) PluginGet(ctx context.Context, id string) (PluginRow, bool, error) {
	rows, e := d.PluginList(ctx)
	for _, r := range rows {
		if r.ID == id {
			return r, true, e
		}
	}
	return PluginRow{}, false, e
}
func (d *DB) PluginUpsert(ctx context.Context, p PluginRow) error {
	_, e := d.db.ExecContext(ctx, "INSERT INTO plugins VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version,source=excluded.source,enabled=excluded.enabled,installed_at=excluded.installed_at", p.ID, p.Version, p.Source, p.Enabled, p.InstalledAt.UTC().Format("2006-01-02T15:04:05.000000000Z07:00"))
	return apperr.File(e)
}
func (d *DB) PluginDelete(ctx context.Context, id string) error {
	_, e := d.db.ExecContext(ctx, "DELETE FROM plugins WHERE id=?", id)
	return apperr.File(e)
}
