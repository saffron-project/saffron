package netproxy

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"saffron/internal/apperr"
	"saffron/internal/proxyconfig"
	"strings"
	"testing"
	"time"
)

func TestFetch(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/slow":
			time.Sleep(40 * time.Millisecond)
		case "/redirect":
			http.Redirect(w, r, "/binary", 302)
			return
		case "/multipart":
			if e := r.ParseMultipartForm(1024); e != nil {
				t.Error(e)
			}
			if r.FormValue("field") != "value" {
				t.Error(r.Form)
			}
		case "/binary":
			w.Header().Add("X-Test", "one")
			w.Header().Add("X-Test", "two")
			w.WriteHeader(418)
			w.Write([]byte{0, 1, 2})
			return
		}
		w.Write([]byte("ok"))
	}))
	defer s.Close()
	b := NewBinding(New(nil))
	r, e := b.Fetch(Request{URL: s.URL + "/redirect", ResponseType: "base64"})
	if e != nil || r.Status != 418 || r.Body != "AAEC" || r.Headers["x-test"] != "one, two" {
		t.Fatal(r, e)
	}
	if _, e = b.Fetch(Request{URL: s.URL + "/multipart", Method: "POST", Multipart: []Part{{Name: "field", Text: "value"}}}); e != nil {
		t.Fatal(e)
	}
	if _, e = b.Fetch(Request{URL: s.URL + "/slow", TimeoutMs: 1}); apperr.CodeOf(e) != apperr.Timeout {
		t.Fatal(e)
	}
	for _, r := range []Request{{URL: "file:///tmp/a"}, {URL: s.URL, BodyText: "x", BodyBase64: "eA=="}, {URL: s.URL, BodyText: strings.Repeat("x", limit+1)}} {
		if _, e = b.Fetch(r); apperr.CodeOf(e) != apperr.Invalid {
			t.Fatal(e)
		}
	}
}
func TestErrorRedactsCredentials(t *testing.T) {
	b := NewBinding(New(nil))
	_, e := b.Fetch(Request{URL: "http://user:password@127.0.0.1:1/private?secret=abc"})
	if e == nil || strings.Contains(e.Error(), "password") || strings.Contains(e.Error(), "secret") {
		t.Fatal(e)
	}
}

type memorySettings struct{ raw json.RawMessage }

func (s *memorySettings) Get(scope, key string) (json.RawMessage, bool, error) {
	if scope != "core" || key != proxyconfig.SettingKey || len(s.raw) == 0 {
		return nil, false, nil
	}
	return s.raw, true, nil
}

func settingJSON(t *testing.T, c proxyconfig.Config) json.RawMessage {
	t.Helper()
	raw, e := json.Marshal(c)
	if e != nil {
		t.Fatal(e)
	}
	return raw
}

func proxyServer(t *testing.T, status int, body string, hits *int) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*hits++
		w.WriteHeader(status)
		w.Write([]byte(body))
	}))
}

func TestProxyPriority(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("direct")) }))
	defer target.Close()
	var explicitHits, globalHits, fallbackHits int
	explicitProxy := proxyServer(t, 201, "explicit", &explicitHits)
	defer explicitProxy.Close()
	globalProxy := proxyServer(t, 202, "global", &globalHits)
	defer globalProxy.Close()

	fallback := &http.Transport{Proxy: func(*http.Request) (*url.URL, error) {
		fallbackHits++
		u, e := url.Parse("http://127.0.0.1:1")
		return u, e
	}}
	settings := &memorySettings{raw: settingJSON(t, proxyconfig.Config{Mode: proxyconfig.ModeCustom, URL: globalProxy.URL})}
	b := NewBinding(New(NewProxyTransport(settings, fallback)))

	r, e := b.Fetch(Request{URL: target.URL, Proxy: &proxyconfig.Config{Mode: proxyconfig.ModeCustom, URL: explicitProxy.URL}})
	if e != nil || r.Status != 201 || explicitHits != 1 || globalHits != 0 || fallbackHits != 0 {
		t.Fatal(r, e, explicitHits, globalHits, fallbackHits)
	}
	r, e = b.Fetch(Request{URL: target.URL})
	if e != nil || r.Status != 202 || globalHits != 1 || fallbackHits != 0 {
		t.Fatal(r, e, globalHits, fallbackHits)
	}
	r, e = b.Fetch(Request{URL: target.URL, Proxy: &proxyconfig.Config{Mode: proxyconfig.ModeDirect}})
	if e != nil || r.Status != 200 || r.Body != "direct" || fallbackHits != 0 {
		t.Fatal(r, e, fallbackHits)
	}
	if _, e = b.Fetch(Request{URL: target.URL, Proxy: &proxyconfig.Config{Mode: "bad"}}); apperr.CodeOf(e) != apperr.Invalid {
		t.Fatal(e)
	}
}

func TestGlobalProxyChangesImmediately(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("direct")) }))
	defer target.Close()
	var hits int
	proxy := proxyServer(t, 203, "global", &hits)
	defer proxy.Close()
	settings := &memorySettings{raw: settingJSON(t, proxyconfig.Config{Mode: proxyconfig.ModeDirect})}
	fallbackHits := 0
	fallback := &http.Transport{Proxy: func(*http.Request) (*url.URL, error) {
		fallbackHits++
		return url.Parse("http://127.0.0.1:1")
	}}
	b := NewBinding(New(NewProxyTransport(settings, fallback)))
	if r, e := b.Fetch(Request{URL: target.URL}); e != nil || r.Status != 200 || hits != 0 || fallbackHits != 0 {
		t.Fatal(r, e, hits, fallbackHits)
	}
	settings.raw = settingJSON(t, proxyconfig.Config{Mode: proxyconfig.ModeCustom, URL: proxy.URL})
	if r, e := b.Fetch(Request{URL: target.URL}); e != nil || r.Status != 203 || hits != 1 || fallbackHits != 0 {
		t.Fatal(r, e, hits, fallbackHits)
	}
}

func TestEnvironmentProxyFallback(t *testing.T) {
	if os.Getenv("SAFFRON_PROXY_HELPER") == "1" {
		b := NewBinding(New(NewProxyTransport(&memorySettings{}, nil)))
		r, e := b.Fetch(Request{URL: "http://target.example/"})
		if e != nil || r.Status != 203 || r.Body != "environment" {
			fmt.Fprintf(os.Stderr, "unexpected response: %+v %v", r, e)
			os.Exit(1)
		}
		return
	}
	var hits int
	proxy := proxyServer(t, 203, "environment", &hits)
	defer proxy.Close()
	cmd := exec.Command(os.Args[0], "-test.run=^TestEnvironmentProxyFallback$")
	cmd.Env = append(os.Environ(), "SAFFRON_PROXY_HELPER=1", "HTTP_PROXY="+proxy.URL, "NO_PROXY=")
	out, e := cmd.CombinedOutput()
	if e != nil || hits != 1 {
		t.Fatalf("%v %s hits=%d", e, out, hits)
	}
}
