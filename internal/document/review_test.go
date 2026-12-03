package document

import (
	"go.yaml.in/yaml/v3"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"testing"
)

func TestReviewAnchoredField(t *testing.T) {
	_, b, root := setup(t, "---\ntitle: &name Old\nmirror: *name\n---\nbody")
	d, e := b.Open("a.md")
	if e != nil {
		t.Fatal(e)
	}
	r := request(d, "body")
	r.Meta = []MetaOp{{Op: "set", Key: "title", Value: "New"}}
	_, e = b.Save(r)
	if e != nil {
		t.Fatal(e)
	}
	data, _ := os.ReadFile(filepath.Join(root, "a.md"))
	after, e := b.Read("a.md")
	t.Logf("bytes=%s readError=%v metaError=%s", data, e, after.MetaError)
	if after.MetaError != "" {
		t.Fatal("save produced invalid YAML")
	}
}
func TestReviewClosedFrontMatterNoNewline(t *testing.T) {
	_, b, root := setup(t, "---\ntitle: Existing\n---")
	d, _ := b.Open("a.md")
	_, e := b.Save(request(d, "new body\n"))
	if e != nil {
		t.Fatal(e)
	}
	data, _ := os.ReadFile(filepath.Join(root, "a.md"))
	after, _ := b.Read("a.md")
	t.Logf("bytes=%q metadata=%v", data, after.Meta)
	if after.Meta["title"] != "Existing" {
		t.Fatal("front matter merged into body")
	}
}

func TestAnchoredFieldDeletionCannotWriteInvalidYAML(t *testing.T) {
	_, b, root := setup(t, "---\ntitle: &name Old\nmirror: *name\n---\nbody")
	before, err := os.ReadFile(filepath.Join(root, "a.md"))
	if err != nil {
		t.Fatal(err)
	}
	doc, err := b.Open("a.md")
	if err != nil {
		t.Fatal(err)
	}
	req := request(doc, "body")
	req.Meta = []MetaOp{{Op: "delete", Key: "title"}}
	if _, err = b.Save(req); err == nil {
		t.Fatal("deleting a referenced anchor must fail safely")
	}
	after, err := os.ReadFile(filepath.Join(root, "a.md"))
	if err != nil || string(before) != string(after) {
		t.Fatal("failed metadata edit changed the file")
	}
}

func TestClosedCRLFFrontMatterRetainsBoundary(t *testing.T) {
	_, b, _ := setup(t, "---\r\ntitle: Existing\r\n---")
	doc, err := b.Open("a.md")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = b.Save(request(doc, "new body\n")); err != nil {
		t.Fatal(err)
	}
	got, err := b.Read("a.md")
	if err != nil || got.Meta["title"] != "Existing" || got.Body != "new body\n" {
		t.Fatalf("invalid boundary: %#v %v", got, err)
	}
}

func TestMetadataWriteCannotAdoptReplacementWithOldToken(t *testing.T) {
	s, b, root := setup(t, "original body")
	doc, err := b.Open("a.md")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(filepath.Join(root, "a.md"), filepath.Join(root, "old.md")); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(root, "a.md"), []byte("replacement body"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = s.UpdateFrontMatter("a.md", func(*yaml.Node) error { return nil }); err != nil {
		t.Fatal(err)
	}
	s.OnIdentityChange("a.md")
	req := request(doc, "old editor body")
	req.Resolve = "mine"
	req.FullMeta = map[string]any{}
	if _, err = b.Save(req); apperr.CodeOf(err) != apperr.Conflict {
		t.Fatalf("old identity accepted: %v", err)
	}
	got, err := b.Read("a.md")
	if err != nil || got.Body != "replacement body" {
		t.Fatalf("replacement overwritten: %#v %v", got, err)
	}
}
