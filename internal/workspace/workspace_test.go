package workspace

import (
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/document"
	"sync"
	"testing"
	"time"
)

func TestLibrarySafetyAndConcurrency(t *testing.T) {
	root := t.TempDir()
	os.Mkdir(filepath.Join(root, ".drafts"), 0755)
	os.Mkdir(filepath.Join(root, ".git"), 0755)
	os.WriteFile(filepath.Join(root, ".drafts", "a.md"), []byte("---\ntitle: Title\n---\ntext"), 0644)
	os.WriteFile(filepath.Join(root, ".a.md.saffron-tmp"), []byte("stale"), 0600)
	os.Symlink(root, filepath.Join(root, "link"))
	d := document.New(nil)
	s := New(d, nil, nil)
	defer s.Close()
	b := NewBinding(s)
	if _, e := b.Open(root); e != nil {
		t.Fatal(e)
	}
	if _, e := os.Stat(filepath.Join(root, ".a.md.saffron-tmp")); !os.IsNotExist(e) {
		t.Fatal(e)
	}
	tree, e := b.Tree()
	if e != nil || len(tree.Children) != 1 || tree.Children[0].Name != ".drafts" {
		t.Fatal(tree, e)
	}
	index, e := b.Index()
	if e != nil || len(index) != 1 || index[0].Title != "Title" {
		t.Fatal(index, e)
	}
	var wg sync.WaitGroup
	names := make(chan string, 20)
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			n, e := b.WriteAsset(".drafts/a.md", "image.png", []byte("image"))
			if e != nil {
				t.Error(e)
			}
			names <- n
		}()
	}
	wg.Wait()
	close(names)
	seen := map[string]bool{}
	for n := range names {
		if seen[n] {
			t.Fatal("asset overwritten", n)
		}
		seen[n] = true
	}
	doc, _ := document.NewBinding(d).Open(".drafts/a.md")
	if _, e = b.Rename(".drafts", "renamed", false); e != nil {
		t.Fatal(e)
	}
	body := "stale"
	_, e = document.NewBinding(d).Save(document.SaveRequest{Path: doc.Path, BaseHash: doc.Hash, RootEpoch: doc.RootEpoch, WriteToken: doc.WriteToken, Body: &body})
	if apperr.CodeOf(e) != apperr.Conflict {
		t.Fatal(e)
	}
	if _, e = os.Stat(filepath.Join(root, ".drafts")); !os.IsNotExist(e) {
		t.Fatal("old path revived")
	}
}
func TestCreateDirDefaultUnique(t *testing.T) {
	root := t.TempDir()
	d := document.New(nil)
	s := New(d, nil, nil)
	defer s.Close()
	b := NewBinding(s)
	if _, e := b.Open(root); e != nil {
		t.Fatal(e)
	}
	first, e := b.CreateDir("", "")
	if e != nil || first != "未命名" {
		t.Fatal(first, e)
	}
	second, e := b.CreateDir("", "  ")
	if e != nil || second != "未命名 2" {
		t.Fatal(second, e)
	}
	if _, e = b.CreateDir("", "未命名"); apperr.CodeOf(e) != apperr.AlreadyExists {
		t.Fatal(e)
	}
	nested, e := b.CreateDir(first, "")
	if e != nil || nested != "未命名/未命名" {
		t.Fatal(nested, e)
	}
}
func TestWatcherExternalChange(t *testing.T) {
	root := t.TempDir()
	os.WriteFile(filepath.Join(root, "a.md"), []byte("old"), 0600)
	events := make(chan string, 20)
	d := document.New(func(name string, _ any) { events <- name })
	s := New(d, nil, nil)
	defer s.Close()
	if _, e := NewBinding(s).Open(root); e != nil {
		t.Fatal(e)
	}
	document.NewBinding(d).Open("a.md")
	time.Sleep(150 * time.Millisecond)
	info, _ := os.Stat(filepath.Join(root, "a.md"))
	os.WriteFile(filepath.Join(root, "a.md"), []byte("new"), 0600)
	os.Chtimes(filepath.Join(root, "a.md"), info.ModTime(), info.ModTime())
	select {
	case n := <-events:
		if n != "document:external-change" {
			t.Fatal(n)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("watcher missed write")
	}
}
func TestNaturalSort(t *testing.T) {
	if !natural("file2", "file10") || natural("file10", "file2") {
		t.Fatal("numeric ordering")
	}
}
