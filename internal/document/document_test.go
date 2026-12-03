package document

import (
	"go.yaml.in/yaml/v3"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"strings"
	"sync"
	"testing"
)

func setup(t *testing.T, content string) (*Service, *Binding, string) {
	t.Helper()
	root := t.TempDir()
	if e := os.WriteFile(filepath.Join(root, "a.md"), []byte(content), 0640); e != nil {
		t.Fatal(e)
	}
	s := New(nil)
	s.SetRoot(root)
	return s, NewBinding(s), root
}
func request(d Doc, body string) SaveRequest {
	return SaveRequest{Path: d.Path, BaseHash: d.Hash, Body: &body, RootEpoch: d.RootEpoch, WriteToken: d.WriteToken}
}
func TestRoundTrip(t *testing.T) {
	for _, text := range []string{"plain\n", "---\n# comment\n---\nbody\n", "---\nnull\n...\nbody", "---\n[1, 2]\n---\nbody", "---\ninvalid: [\n---\nbody", "---\nmissing end", "\xef\xbb\xbf---\r\ntitle: Hello # keep\r\nunknown: value\r\n...\r\nbody\r\n"} {
		t.Run(text, func(t *testing.T) {
			_, b, root := setup(t, text)
			d, e := b.Open("a.md")
			if e != nil {
				t.Fatal(e)
			}
			r := request(d, d.Body)
			if _, e = b.Save(r); e != nil {
				t.Fatal(e)
			}
			got, _ := os.ReadFile(filepath.Join(root, "a.md"))
			if string(got) != text {
				t.Fatalf("round trip changed bytes: %q", got)
			}
			if d.MetaError != "" {
				r.Meta = []MetaOp{{Op: "set", Key: "title", Value: "bad"}}
				if _, e = b.Save(r); apperr.CodeOf(e) != apperr.Invalid {
					t.Fatal(e)
				}
			}
		})
	}
}
func TestConflictIdentityAndLineage(t *testing.T) {
	s, b, root := setup(t, "---\ntitle: old\n---\nbody")
	d, _ := b.Open("a.md")
	if e := s.UpdateFrontMatter("a.md", func(m *yaml.Node) error {
		m.Content = append(m.Content, &yaml.Node{Kind: yaml.ScalarNode, Value: "extra"}, &yaml.Node{Kind: yaml.ScalarNode, Value: "x"})
		return nil
	}); e != nil {
		t.Fatal(e)
	}
	if _, e := b.Save(request(d, "edited")); e != nil {
		t.Fatal("own metadata should rebase", e)
	}
	d, _ = b.Open("a.md")
	os.WriteFile(filepath.Join(root, "a.md"), []byte("external"), 0640)
	s.UpdateFrontMatter("a.md", func(m *yaml.Node) error { return nil })
	if _, e := b.Save(request(d, "lost")); apperr.CodeOf(e) != apperr.Conflict {
		t.Fatal("external edit overwritten", e)
	}
	r := request(d, "mine")
	r.Resolve = "mine"
	r.FullMeta = map[string]any{"title": "mine"}
	if _, e := b.Save(r); e != nil {
		t.Fatal(e)
	}
	unlock := s.BeginLibraryMutation()
	s.Moved("a.md", "b.md")
	os.Rename(filepath.Join(root, "a.md"), filepath.Join(root, "b.md"))
	unlock()
	os.WriteFile(filepath.Join(root, "a.md"), []byte("new identity"), 0600)
	if _, e := b.Save(r); apperr.CodeOf(e) != apperr.Conflict {
		t.Fatal(e)
	}
	s.SetRoot(root)
	r.Path = "b.md"
	if _, e := b.Save(r); apperr.CodeOf(e) != apperr.Conflict {
		t.Fatal(e)
	}
}
func TestConcurrentSaveOnlyOneWins(t *testing.T) {
	_, b, _ := setup(t, "original")
	d, _ := b.Open("a.md")
	var wg sync.WaitGroup
	wins := make(chan bool, 20)
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); _, e := b.Save(request(d, "new")); wins <- e == nil }()
	}
	wg.Wait()
	close(wins)
	n := 0
	for ok := range wins {
		if ok {
			n++
		}
	}
	if n != 1 {
		t.Fatal(n)
	}
}
func TestCRLFAndAtomicFailure(t *testing.T) {
	_, b, root := setup(t, "---\r\ntitle: old # preserved\r\nunknown: 2\r\n---\r\nbody\r\n")
	d, _ := b.Open("a.md")
	r := request(d, "new\n")
	r.Meta = []MetaOp{{Op: "set", Key: "new", Value: true}}
	if _, e := b.Save(r); e != nil {
		t.Fatal(e)
	}
	got, _ := os.ReadFile(filepath.Join(root, "a.md"))
	if strings.Contains(strings.ReplaceAll(string(got), "\r\n", ""), "\n") || !strings.Contains(string(got), "# preserved") {
		t.Fatal(string(got))
	}
	d, _ = b.Open("a.md")
	os.WriteFile(filepath.Join(root, ".a.md.saffron-tmp"), []byte("occupied"), 0600)
	if _, e := b.Save(request(d, "fail")); e == nil {
		t.Fatal("expected atomic failure")
	}
	after, _ := os.ReadFile(filepath.Join(root, "a.md"))
	if string(after) != string(got) {
		t.Fatal("changed on failure")
	}
}
