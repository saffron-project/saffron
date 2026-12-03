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
