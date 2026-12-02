//go:build darwin

package nativecap

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestNativeTrashHTMLAndReveal(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "trash-me.txt")
	if err := os.WriteFile(path, []byte("trash"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Trash(path); err != nil {
		t.Fatalf("trash: %v", err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("file still exists after trash: %v", err)
	}

	if err := WriteHTMLClipboard("<b>spike</b>", "spike"); err != nil {
		t.Fatalf("clipboard: %v", err)
	}
	html, err := exec.Command("pbpaste", "-Prefer", "public.html").Output()
	if err != nil {
		t.Fatalf("read html pasteboard: %v", err)
	}
	if string(html) != "<b>spike</b>" {
		t.Fatalf("html clipboard mismatch: %q", string(html))
	}
	plain, err := exec.Command("pbpaste").Output()
	if err != nil {
		t.Fatalf("read plain pasteboard: %v", err)
	}
	if string(plain) != "spike" {
		t.Fatalf("plain clipboard mismatch: %q", string(plain))
	}

	revealPath := filepath.Join(dir, "reveal-me.txt")
	if err := os.WriteFile(revealPath, []byte("reveal"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Reveal(revealPath); err != nil {
		t.Fatalf("reveal: %v", err)
	}
}
