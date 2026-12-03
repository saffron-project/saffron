package document

import (
	"os"
	"path/filepath"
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
