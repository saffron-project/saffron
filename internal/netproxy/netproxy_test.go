package netproxy

import (
	"net/http"
	"net/http/httptest"
	"saffron/internal/apperr"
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
