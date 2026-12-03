package platform

import (
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"testing"
)

func TestDialogsAndURLs(t *testing.T) {
	root := t.TempDir()
	small := filepath.Join(root, "image.png")
	os.WriteFile(small, []byte("image"), 0644)
	large := filepath.Join(root, "large.png")
	f, _ := os.Create(large)
	f.Truncate(20*1024*1024 + 1)
	f.Close()
	called := ""
	s := New(Dialogs{Files: func(PickFilesOptions) ([]string, error) {
		return []string{small, large, filepath.Join(root, "missing")}, nil
	}, OpenExternal: func(u string) error { called = u; return nil }})
	r, e := s.PickFiles(PickFilesOptions{})
	if e != nil || len(r.Files) != 1 || len(r.Skipped) != 2 || r.Skipped[0].Reason != "too_large" || r.Skipped[1].Reason != "unreadable" {
		t.Fatal(r, e)
	}
	for _, u := range []string{"file:///tmp/x", "javascript:alert(1)", "https:"} {
		if e = s.OpenExternal(u); apperr.CodeOf(e) != apperr.Invalid {
			t.Fatal(u, e)
		}
	}
	for _, u := range []string{"https://example.com", "mailto:author@example.com"} {
		if e = s.OpenExternal(u); e != nil || called != u {
			t.Fatal(e, called)
		}
	}
}
