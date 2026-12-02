//go:build linux

package nativecap

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNativeTrashHTMLClipboardAndReveal(t *testing.T) {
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

	if !GTKAvailableForTest() {
		t.Skip("GTK display is unavailable")
	}
	if err := WriteHTMLClipboard("<b>ci-spike</b>", "ci-spike"); err != nil {
		t.Fatalf("clipboard: %v", err)
	}
	html, err := ReadHTMLClipboardForTest()
	if err != nil {
		t.Fatalf("read html clipboard: %v", err)
	}
	if !strings.Contains(html, "<b>ci-spike</b>") {
		t.Fatalf("html clipboard mismatch: %q", html)
	}
	plain, err := ReadPlainClipboardForTest()
	if err != nil {
		t.Fatalf("read plain clipboard: %v", err)
	}
	if plain != "ci-spike" {
		t.Fatalf("plain clipboard mismatch: %q", plain)
	}

	revealPath := filepath.Join(dir, "reveal-me.txt")
	if err := os.WriteFile(revealPath, []byte("reveal"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Reveal(revealPath); err != nil {
		t.Fatalf("reveal: %v", err)
	}
}
