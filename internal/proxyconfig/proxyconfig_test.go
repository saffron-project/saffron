package proxyconfig

import (
	"encoding/json"
	"net/url"
	"saffron/internal/apperr"
	"testing"
)

func mustURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	u, e := url.Parse(raw)
	if e != nil {
		t.Fatal(e)
	}
	return u
}

func TestValidate(t *testing.T) {
	valid := []Config{
		{Mode: ModeInherit},
		{Mode: ModeDirect},
		{Mode: ModeCustom, URL: "http://127.0.0.1:7890"},
		{Mode: ModeCustom, URL: "socks5h://user:pass@proxy.example:1080", NoProxy: "localhost,.example.com,192.168.0.0/16,[::1]"},
		{Mode: ModeDirect, URL: "https://proxy.example"},
	}
	for _, c := range valid {
		if e := Validate(c); e != nil {
			t.Errorf("%+v: %v", c, e)
		}
	}
	invalidConfigs := []Config{
		{},
		{Mode: "bad"},
		{Mode: ModeCustom},
		{Mode: ModeCustom, URL: "ftp://proxy.example"},
		{Mode: ModeCustom, URL: "http://proxy.example/path"},
		{Mode: ModeCustom, URL: "http://proxy.example/?x=1"},
		{Mode: ModeCustom, URL: "http://proxy.example", NoProxy: "http://example.com"},
		{Mode: ModeCustom, URL: "http://proxy.example", NoProxy: "example.com:bad"},
		{Mode: ModeCustom, URL: "http://proxy.example", NoProxy: "example.com:"},
		{Mode: ModeCustom, URL: "http://proxy.example", NoProxy: "[::1]bad"},
	}
	for _, c := range invalidConfigs {
		if apperr.CodeOf(Validate(c)) != apperr.Invalid {
			t.Errorf("%+v accepted", c)
		}
	}
}

func TestParseJSON(t *testing.T) {
	c, e := ParseJSON(json.RawMessage(`{"mode":"custom","url":"http://proxy:8080","noProxy":"localhost"}`))
	if e != nil || c.Mode != ModeCustom || c.URL != "http://proxy:8080" {
		t.Fatal(c, e)
	}
	if _, e = ParseJSON(json.RawMessage(`[]`)); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
}

func TestBypassed(t *testing.T) {
	tests := []struct {
		rule   string
		target string
		want   bool
	}{
		{"example.com", "https://example.com/", true},
		{"example.com", "https://api.example.com/", true},
		{"example.com", "https://notexample.com/", false},
		{".example.com", "https://api.example.com/", true},
		{"*", "https://anything.test/", true},
		{"exact.test:443", "https://exact.test/", true},
		{"exact.test:444", "https://exact.test/", false},
		{"127.0.0.1", "http://127.0.0.1/", true},
		{"127.0.0.2", "http://127.0.0.1/", false},
		{"192.168.0.0/16", "http://192.168.1.10/", true},
		{"192.168.0.0/16", "http://192.170.1.10/", false},
		{"[::1]", "http://[::1]/", true},
		{"2001:db8::/32", "http://[2001:db8::1]/", true},
		{"2001:db8::/32", "http://[2001:db9::1]/", false},
	}
	for _, test := range tests {
		if got := Bypassed(test.rule, mustURL(t, test.target)); got != test.want {
			t.Errorf("Bypassed(%q, %q) = %v, want %v", test.rule, test.target, got, test.want)
		}
	}
}

func TestChoose(t *testing.T) {
	target := mustURL(t, "https://example.com/")
	global := &Config{Mode: ModeCustom, URL: "http://global:8080"}
	explicit := &Config{Mode: ModeCustom, URL: "http://explicit:8080"}
	u, decided, e := Choose(target, explicit, global)
	if e != nil || !decided || u.String() != "http://explicit:8080" {
		t.Fatal(u, decided, e)
	}
	u, decided, e = Choose(target, &Config{Mode: ModeDirect}, global)
	if e != nil || !decided || u != nil {
		t.Fatal(u, decided, e)
	}
	_, decided, e = Choose(target, &Config{Mode: ModeInherit}, nil)
	if e != nil || decided {
		t.Fatal(decided, e)
	}
	_, decided, e = Choose(target, &Config{Mode: ModeCustom, URL: "http://proxy:8080", NoProxy: "example.com"})
	if e != nil || !decided {
		t.Fatal(decided, e)
	}
}
