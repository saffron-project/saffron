//go:build linux

package nativecap

/*
#cgo linux pkg-config: gtk4
#include <gtk/gtk.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    GMainLoop *loop;
    char *result;
} ClipboardReadData;

static void clipboard_read_done(GObject *source, GAsyncResult *result, gpointer user_data) {
    ClipboardReadData *data = (ClipboardReadData *)user_data;
    GError *error = NULL;
    const char *mime_type = NULL;
    GInputStream *stream = gdk_clipboard_read_finish(GDK_CLIPBOARD(source), result, &mime_type, &error);
    if (stream != NULL) {
        GBytes *bytes = g_input_stream_read_bytes(stream, 1024 * 1024, NULL, &error);
        if (bytes != NULL) {
            gsize len = 0;
            gconstpointer raw = g_bytes_get_data(bytes, &len);
            data->result = malloc(len + 1);
            memcpy(data->result, raw, len);
            data->result[len] = 0;
            g_bytes_unref(bytes);
        }
        g_object_unref(stream);
    }
    if (error != NULL) g_error_free(error);
    g_main_loop_quit(data->loop);
}

static int write_html_clipboard(const char *html, const char *plain) {
    if (!gtk_init_check()) return 0;
    GdkDisplay *display = gdk_display_get_default();
    if (display == NULL) return 0;
    GdkClipboard *clipboard = gdk_display_get_clipboard(display);
    GdkContentProvider *providers[] = {
        gdk_content_provider_new_for_bytes("text/html", g_bytes_new(html, strlen(html))),
        gdk_content_provider_new_for_bytes("text/plain", g_bytes_new(plain, strlen(plain))),
    };
    GdkContentProvider *provider = gdk_content_provider_new_union(providers, 2);
    gboolean ok = gdk_clipboard_set_content(clipboard, provider);
    g_object_unref(provider);
    while (g_main_context_pending(NULL)) g_main_context_iteration(NULL, FALSE);
    return ok ? 1 : 0;
}

static char *read_clipboard_target(const char *target_name) {
    if (!gtk_init_check()) return NULL;
    GdkDisplay *display = gdk_display_get_default();
    if (display == NULL) return NULL;
    GdkClipboard *clipboard = gdk_display_get_clipboard(display);
    const char *mime_types[] = {target_name, NULL};
    ClipboardReadData data = {g_main_loop_new(NULL, FALSE), NULL};
    gdk_clipboard_read_async(clipboard, mime_types, 0, NULL, clipboard_read_done, &data);
    g_main_loop_run(data.loop);
    g_main_loop_unref(data.loop);
    return data.result;
}

static int gtk_available() {
    return gtk_init_check() ? 1 : 0;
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
	cTarget := C.CString("text/plain")
	defer C.free(unsafe.Pointer(cTarget))
	out := C.read_clipboard_target(cTarget)
	if out == nil {
		return "", errors.New("no text/plain clipboard data")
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
	var showItemsErr error
	if _, err := exec.LookPath("dbus-send"); err == nil {
		cmd := exec.Command("dbus-send", "--session", "--print-reply", "--dest=org.freedesktop.FileManager1", "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1.ShowItems", "array:string:"+uri, "string:")
		if output, err := cmd.CombinedOutput(); err == nil {
			return nil
		} else {
			showItemsErr = fmt.Errorf("FileManager1 ShowItems: %v: %s", err, strings.TrimSpace(string(output)))
		}
	}
	cmd := exec.Command("xdg-open", filepath.Dir(abs))
	if err := cmd.Start(); err != nil {
		if showItemsErr != nil {
			return fmt.Errorf("%v; fallback xdg-open: %w", showItemsErr, err)
		}
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
