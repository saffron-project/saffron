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
	if e = b.Set("core", "plugins.autoCheckUpdates", json.RawMessage(`false`)); e != nil {
		t.Fatal(e)
	}
	if e = b.Reset("core", "statusBar.visible"); e != nil {
		t.Fatal(e)
	}
	m, _ = b.GetAll("core")
	if string(m["statusBar.visible"]) != "true" || events != 3 {
		t.Fatal(m, events)
	}
	if string(m["network.proxy"]) != `{"mode":"inherit"}` {
		t.Fatal(m["network.proxy"])
	}
	for _, raw := range []string{`{"mode":"bad"}`, `{"mode":"custom","url":"ftp://proxy"}`, `{"mode":"custom","url":"http://proxy","noProxy":"bad rule"}`} {
		if e = b.Set("core", "network.proxy", json.RawMessage(raw)); e == nil {
			t.Fatal("accepted invalid proxy", raw)
		}
	}
	valid := json.RawMessage(`{"mode":"custom","url":"http://127.0.0.1:7890","noProxy":"localhost"}`)
	if e = b.Set("core", "network.proxy", valid); e != nil {
		t.Fatal(e)
	}
	v, ok, e := New(db.DB, nil).Get("core", "network.proxy")
	if e != nil || !ok || string(v) != string(valid) {
		t.Fatal(string(v), ok, e)
	}
}

func TestUpdateSourceSettings(t *testing.T) {
	db, e := store.Open(filepath.Join(t.TempDir(), "db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.DB.Close()
	b := NewBinding(New(db.DB, nil))
	m, e := b.GetAll("core")
	if e != nil || string(m[UpdateSourceSettingKey]) != `{"channel":"stable","mode":"default"}` {
		t.Fatal(m[UpdateSourceSettingKey], e)
	}
	for _, raw := range []string{
		`{"channel":"beta","mode":"default"}`,
		`{"channel":"stable","mode":"mirror"}`,
		`{"channel":"stable","mode":"custom"}`,
		`{"channel":"stable","mode":"custom","url":"ftp://example.com/update.json"}`,
		`{"channel":"stable","mode":"custom","url":"https://user:pass@example.com/update.json"}`,
		`{"channel":"stable","mode":"custom","url":"https://example.com/update.json#fragment"}`,
		`{"channel":"stable","mode":"custom","url":"https://example.com/a b.json"}`,
	} {
		if e = b.Set("core", UpdateSourceSettingKey, json.RawMessage(raw)); e == nil {
			t.Fatal("accepted invalid update source", raw)
		}
	}
	valid := json.RawMessage(`{"channel":"nightly","mode":"custom","url":"https://example.com/{{channel}}/update.json"}`)
	if e = b.Set("core", UpdateSourceSettingKey, valid); e != nil {
		t.Fatal(e)
	}
	v, ok, e := New(db.DB, nil).Get("core", UpdateSourceSettingKey)
	if e != nil || !ok || string(v) != string(valid) {
		t.Fatal(string(v), ok, e)
	}
}

func TestUpdateManifestURL(t *testing.T) {
	for _, test := range []struct {
		source UpdateSource
		want   string
	}{
		{UpdateSource{Channel: UpdateChannelStable, Mode: UpdateSourceDefault}, "https://github.com/saffron-project/saffron/releases/download/stable/update.json"},
		{UpdateSource{Channel: UpdateChannelNightly, Mode: UpdateSourceDefault}, "https://github.com/saffron-project/saffron/releases/download/nightly/update.json"},
		{UpdateSource{Channel: UpdateChannelNightly, Mode: UpdateSourceCustom, URL: "http://127.0.0.1/update.json"}, "http://127.0.0.1/update.json"},
	} {
		if got := UpdateManifestURL(test.source); got != test.want {
			t.Fatalf("UpdateManifestURL(%+v) = %q, want %q", test.source, got, test.want)
		}
	}
}
