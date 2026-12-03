package history

import (
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/document"
	"testing"
)

func TestHistoryPreservesContent(t *testing.T) {
	for _, text := range []string{"body", "---\ntitle: Existing\n---\nbody", "---\nsaffron: bad\n---\nbody"} {
		root := t.TempDir()
		p := filepath.Join(root, "a.md")
		os.WriteFile(p, []byte(text), 0644)
		d := document.New(nil)
		d.SetRoot(root)
		b := NewBinding(New(d))
		r := Record{Platform: "wordpress", Account: "author@example", URL: "https://example.com/post", At: "2026-01-01T12:00:00+08:00"}
		e := b.Add("a.md", r)
		if text == "---\nsaffron: bad\n---\nbody" {
			if apperr.CodeOf(e) != apperr.Invalid {
				t.Fatal(e)
			}
			raw, _ := os.ReadFile(p)
			if string(raw) != text {
				t.Fatal("invalid metadata overwritten")
			}
			continue
		}
		if e != nil {
			t.Fatal(e)
		}
		r.At = "2026-02-01T12:00:00+08:00"
		b.Add("a.md", r)
		list, e := b.List("a.md")
		if e != nil || len(list) != 2 || list[0].At != r.At {
			t.Fatal(list, e)
		}
		got, _ := d.Read("a.md")
		if got.Body != "body" {
			t.Fatal(got)
		}
	}
}
