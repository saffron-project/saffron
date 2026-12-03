package libpath

import (
	"os"
	"path/filepath"
	"testing"
)

func TestUnsafePaths(t *testing.T) {
	root := t.TempDir()
	os.Symlink(t.TempDir(), filepath.Join(root, "link"))
	for _, p := range []string{"/tmp", "../a", "a/../b", "a\\b", "%2e%2e/a", "a%2fb", "link/a", "a//b"} {
		if _, e := Resolve(root, p); e == nil {
			t.Errorf("accepted %s", p)
		}
	}
	if _, e := Resolve(root, "assets/new.png"); e != nil {
		t.Fatal(e)
	}
	for _, n := range []string{" ", "..", "a:b", "bad\x00"} {
		if e := ValidName(n); e == nil {
			t.Fatal(n)
		}
	}
}
