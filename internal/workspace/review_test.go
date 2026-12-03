package workspace

import (
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/document"
	"testing"
	"time"
)

func TestReviewDeleteRecreateIdentity(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "a.md")
	os.WriteFile(file, []byte("old"), 0600)
	d := document.New(nil)
	s := New(d, nil, nil)
	defer s.Close()
	NewBinding(s).Open(root)
	b := document.NewBinding(d)
	doc, _ := b.Open("a.md")
	os.Remove(file)
	os.WriteFile(file, []byte("replacement"), 0600)
	time.Sleep(450 * time.Millisecond)
	current, _ := b.Read("a.md")
	t.Log("token unchanged", current.WriteToken == doc.WriteToken)
	body := "stale"
	_, e := b.Save(document.SaveRequest{Path: doc.Path, BaseHash: doc.Hash, Body: &body, FullMeta: map[string]any{}, Resolve: "mine", RootEpoch: doc.RootEpoch, WriteToken: doc.WriteToken})
	if apperr.CodeOf(e) != apperr.Conflict {
		t.Fatalf("stale save accepted after identity replacement: %v", e)
	}
}
func TestReviewPercentName(t *testing.T) {
	root := t.TempDir()
	os.WriteFile(filepath.Join(root, "100%.md"), []byte("body"), 0600)
	d := document.New(nil)
	s := New(d, nil, nil)
	defer s.Close()
	NewBinding(s).Open(root)
	_, e := document.NewBinding(d).Open("100%.md")
	if e != nil {
		t.Fatal(e)
	}
}
