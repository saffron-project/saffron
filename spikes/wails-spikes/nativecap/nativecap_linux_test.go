//go:build linux

package nativecap

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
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

func TestRevealFallsBackToDirectoryWhenFileManagerDBusFails(t *testing.T) {
	bin := t.TempDir()
	dbusSend := filepath.Join(bin, "dbus-send")
	if err := os.WriteFile(dbusSend, []byte("#!/bin/sh\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	marker := filepath.Join(bin, "xdg-open-args")
	xdgOpen := filepath.Join(bin, "xdg-open")
	script := "#!/bin/sh\nprintf '%s' \"$1\" > " + marker + "\n"
	if err := os.WriteFile(xdgOpen, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))

	dir := t.TempDir()
	path := filepath.Join(dir, "reveal-me.txt")
	if err := os.WriteFile(path, []byte("reveal"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Reveal(path); err != nil {
		t.Fatalf("reveal fallback: %v", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if data, err := os.ReadFile(marker); err == nil {
			if string(data) != dir {
				t.Fatalf("xdg-open argument mismatch: %q", data)
			}
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("xdg-open fallback was not invoked")
}
