package netproxy

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestReviewRedirectErrorRedaction(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Location", "http://alice:secretpass@%zz/target?token=secretvalue")
		w.WriteHeader(302)
	}))
	defer s.Close()
	_, err := NewBinding(New(nil)).Fetch(Request{URL: s.URL})
	if err == nil {
		t.Fatal("expected error")
	}
	t.Log(err)
	if strings.Contains(err.Error(), "secretpass") || strings.Contains(err.Error(), "secretvalue") {
		t.Fatal("credential leak")
	}
}
