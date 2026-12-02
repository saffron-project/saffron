//go:build linux

package nativecap

/*
#cgo linux pkg-config: gtk+-3.0
#include <gtk/gtk.h>
#include <stdlib.h>
#include <string.h>

static char *html_copy = NULL;
static char *text_copy = NULL;

static void clipboard_get(GtkClipboard *clipboard, GtkSelectionData *selection_data, guint info, gpointer user_data) {
    if (info == 1) {
        gtk_selection_data_set(selection_data,
            gdk_atom_intern_static_string("text/html"), 8,
            (const guchar *)html_copy, strlen(html_copy));
    } else {
        gtk_selection_data_set_text(selection_data, text_copy, -1);
    }
}

static void clipboard_clear(GtkClipboard *clipboard, gpointer user_data) {
}

static int write_html_clipboard(const char *html, const char *plain) {
    if (!gtk_init_check(NULL, NULL)) return 0;
    g_free(html_copy);
    g_free(text_copy);
    html_copy = g_strdup(html);
    text_copy = g_strdup(plain);
    GtkClipboard *clipboard = gtk_clipboard_get(GDK_SELECTION_CLIPBOARD);
    GtkTargetEntry targets[] = {
        {(gchar *)"UTF8_STRING", 0, 0},
        {(gchar *)"TEXT", 0, 0},
        {(gchar *)"STRING", 0, 0},
        {(gchar *)"text/html", 0, 1},
    };
    if (!gtk_clipboard_set_with_data(clipboard, targets, 4, clipboard_get, clipboard_clear, NULL)) return 0;
    gtk_clipboard_store(clipboard);
    for (int i = 0; i < 20; i++) gtk_main_iteration_do(FALSE);
    return 1;
}

static char *read_clipboard_target(const char *target_name) {
    if (!gtk_init_check(NULL, NULL)) return NULL;
    GtkClipboard *clipboard = gtk_clipboard_get(GDK_SELECTION_CLIPBOARD);
    GtkSelectionData *data = gtk_clipboard_wait_for_contents(clipboard, gdk_atom_intern(target_name, FALSE));
    if (data == NULL) return NULL;
    int len = gtk_selection_data_get_length(data);
    if (len < 0) {
        gtk_selection_data_free(data);
        return NULL;
    }
    char *out = malloc((size_t)len + 1);
    memcpy(out, gtk_selection_data_get_data(data), (size_t)len);
    out[len] = 0;
    gtk_selection_data_free(data);
    return out;
}

static int gtk_available() {
    return gtk_init_check(NULL, NULL) ? 1 : 0;
}
*/
import "C"
import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unsafe"
)

func Trash(path string) error {
	if _, err := exec.LookPath("gio"); err == nil {
		if output, err := exec.Command("gio", "trash", path).CombinedOutput(); err == nil {
			return nil
		} else {
			return fmt.Errorf("gio trash: %v: %s", err, strings.TrimSpace(string(output)))
		}
	}
	return trashFreedesktop(path)
}

func trashFreedesktop(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	root := filepath.Join(home, ".local", "share", "Trash")
	files := filepath.Join(root, "files")
	info := filepath.Join(root, "info")
	if err := os.MkdirAll(files, 0o700); err != nil {
		return err
	}
	if err := os.MkdirAll(info, 0o700); err != nil {
		return err
	}
	name := filepath.Base(abs)
	stamp := time.Now().UTC().Format("20060102T150405.000000000")
	target := filepath.Join(files, name)
	infoPath := filepath.Join(info, name+".trashinfo")
	if _, err := os.Lstat(target); err == nil {
		name += "." + stamp
		target = filepath.Join(files, name)
		infoPath = filepath.Join(info, name+".trashinfo")
	}
	if err := os.Rename(abs, target); err != nil {
		return err
	}
	escaped := (&url.URL{Scheme: "file", Path: abs}).String()
	content := "[Trash Info]\nPath=" + strings.TrimPrefix(escaped, "file://") + "\nDeletionDate=" + time.Now().Format("2006-01-02T15:04:05") + "\n"
	if err := os.WriteFile(infoPath, []byte(content), 0o600); err != nil {
		return err
	}
	return nil
}

func WriteHTMLClipboard(html, plain string) error {
	cHTML := C.CString(html)
	cPlain := C.CString(plain)
	defer C.free(unsafe.Pointer(cHTML))
	defer C.free(unsafe.Pointer(cPlain))
	if C.write_html_clipboard(cHTML, cPlain) == 0 {
		return errors.New("GTK clipboard unavailable or rejected ownership")
	}
	return nil
}

func ReadHTMLClipboardForTest() (string, error) {
	cTarget := C.CString("text/html")
	defer C.free(unsafe.Pointer(cTarget))
	out := C.read_clipboard_target(cTarget)
	if out == nil {
		return "", errors.New("no text/html clipboard data")
	}
	defer C.free(unsafe.Pointer(out))
	return C.GoString(out), nil
}

func ReadPlainClipboardForTest() (string, error) {
	cTarget := C.CString("UTF8_STRING")
	defer C.free(unsafe.Pointer(cTarget))
	out := C.read_clipboard_target(cTarget)
	if out == nil {
		return "", errors.New("no UTF8_STRING clipboard data")
	}
	defer C.free(unsafe.Pointer(out))
	return C.GoString(out), nil
}

func GTKAvailableForTest() bool {
	return C.gtk_available() != 0
}

func Reveal(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	uri := (&url.URL{Scheme: "file", Path: abs}).String()
	if _, err := exec.LookPath("dbus-send"); err == nil {
		cmd := exec.Command("dbus-send", "--session", "--print-reply", "--dest=org.freedesktop.FileManager1", "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1.ShowItems", "array:string:"+uri, "string:")
		if output, err := cmd.CombinedOutput(); err == nil {
			return nil
		} else {
			return fmt.Errorf("FileManager1 ShowItems: %v: %s", err, strings.TrimSpace(string(output)))
		}
	}
	cmd := exec.Command("xdg-open", filepath.Dir(abs))
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
