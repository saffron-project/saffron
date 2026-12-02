//go:build windows

package nativecap

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

func TestCFHTMLOffsets(t *testing.T) {
	doc := cfHTMLDocument("<b>x</b>")
	if !strings.Contains(doc, "Version:0.9\r\n") || !strings.Contains(doc, "<!--StartFragment--><b>x</b><!--EndFragment-->") {
		t.Fatalf("invalid CF_HTML document: %q", doc)
	}
}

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

	if err := WriteHTMLClipboard("<b>ci-spike</b>", "ci-spike"); err != nil {
		t.Fatalf("clipboard: %v", err)
	}
	plain := readUnicodeClipboardForTest(t)
	if plain != "ci-spike" {
		t.Fatalf("plain clipboard mismatch: %q", plain)
	}
	html := readHTMLClipboardForTest(t)
	if !strings.Contains(html, "<b>ci-spike</b>") || !strings.Contains(html, "StartHTML:") {
		t.Fatalf("html clipboard mismatch: %q", html)
	}

	revealPath := filepath.Join(dir, "reveal-me.txt")
	if err := os.WriteFile(revealPath, []byte("reveal"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Reveal(revealPath); err != nil {
		t.Fatalf("reveal: %v", err)
	}
}

func readClipboardBytesForTest(t *testing.T, format uintptr) []byte {
	t.Helper()
	opened, _, err := procOpenClipboard.Call(0)
	if opened == 0 {
		t.Fatalf("OpenClipboard read failed: %v", err)
	}
	defer procCloseClipboard.Call()
	handle, _, err := procGetClipboardData.Call(format)
	if handle == 0 {
		t.Fatalf("GetClipboardData(%d) failed: %v", format, err)
	}
	locked, _, err := procGlobalLock.Call(handle)
	if locked == 0 {
		t.Fatalf("GlobalLock read failed: %v", err)
	}
	defer procGlobalUnlock.Call(handle)
	size, _, err := procGlobalSize.Call(handle)
	if size == 0 {
		t.Fatalf("GlobalSize failed: %v", err)
	}
	out := make([]byte, int(size))
	copy(out, unsafe.Slice((*byte)(unsafe.Pointer(locked)), int(size)))
	return out
}

func readHTMLClipboardForTest(t *testing.T) string {
	name, err := windows.UTF16PtrFromString("HTML Format")
	if err != nil {
		t.Fatal(err)
	}
	format, _, _ := procRegisterClipboardFormat.Call(uintptr(unsafe.Pointer(name)))
	if format == 0 {
		t.Fatal("RegisterClipboardFormatW failed")
	}
	return strings.TrimRight(string(readClipboardBytesForTest(t, format)), "\x00")
}

func readUnicodeClipboardForTest(t *testing.T) string {
	data := readClipboardBytesForTest(t, cfUnicodeText)
	if len(data)%2 != 0 {
		data = data[:len(data)-1]
	}
	words := make([]uint16, len(data)/2)
	_ = binary.Read(bytes.NewReader(data), binary.LittleEndian, words)
	for len(words) > 0 && words[len(words)-1] == 0 {
		words = words[:len(words)-1]
	}
	return windows.UTF16ToString(words)
}
