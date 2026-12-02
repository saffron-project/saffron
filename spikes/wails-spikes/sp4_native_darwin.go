//go:build darwin && !server

package main

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework AppKit
#import <AppKit/AppKit.h>

static void performWindowClose(void *ptr) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSWindow *window = (NSWindow *)ptr;
        [window performClose:nil];
    });
}

static void terminateApplication(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[NSApplication sharedApplication] terminate:nil];
    });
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
	C.terminateApplication()
}
