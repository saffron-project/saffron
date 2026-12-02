//go:build linux && !server

package main

/*
#cgo linux pkg-config: gtk4
#include <gtk/gtk.h>

static gboolean close_idle(gpointer ptr) {
    gtk_window_close(GTK_WINDOW(ptr));
    return G_SOURCE_REMOVE;
}

static void performWindowClose(void *ptr) {
    g_idle_add(close_idle, ptr);
}
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func requestNativeClose(window application.Window) {
	if window != nil {
		C.performWindowClose(window.NativeWindow())
	}
}

func requestNativeQuit() {
}
