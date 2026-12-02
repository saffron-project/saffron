//go:build darwin

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestNativeTrashHTMLAndReveal(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "trash-me.txt")
	if err := os.WriteFile(file, []byte("trash"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := nativeTrashFile(file); err != nil {
		t.Fatalf("trash: %v", err)
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatalf("original still exists: %v", err)
	}
	homeTrash := filepath.Join(os.Getenv("HOME"), ".Trash", "trash-me.txt")
	if _, err := os.Stat(homeTrash); err != nil {
		t.Fatalf("not found in ~/.Trash: %v", err)
	}
	defer os.Remove(homeTrash)

	if err := nativeWriteHTMLClipboard("<b>spike</b>", "spike"); err != nil {
		t.Fatalf("write html clipboard: %v", err)
	}
	out, err := exec.Command("pbpaste", "-Prefer", "public.html").Output()
	if err != nil {
		t.Fatalf("pbpaste html: %v", err)
	}
	if !strings.Contains(string(out), "<b>spike</b>") {
		t.Fatalf("html clipboard mismatch: %q", string(out))
	}

	revealTarget := filepath.Join(dir, "reveal-me.txt")
	if err := os.WriteFile(revealTarget, []byte("reveal"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := nativeRevealFile(revealTarget); err != nil {
		t.Fatalf("reveal: %v", err)
	}
}
