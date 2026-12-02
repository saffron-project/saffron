//go:build darwin && !server

package main

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework AppKit
#import <AppKit/AppKit.h>

static int inspectWindowButtons(void *ptr) {
    @autoreleasepool {
        NSWindow *window = (NSWindow *)ptr;
        int bits = 0;
        if (([window styleMask] & NSWindowStyleMaskTitled) != 0) bits |= 1;
        if (([window styleMask] & NSWindowStyleMaskClosable) != 0) bits |= 2;
        if (([window styleMask] & NSWindowStyleMaskMiniaturizable) != 0) bits |= 4;
        if (([window styleMask] & NSWindowStyleMaskResizable) != 0) bits |= 8;
        if (([window styleMask] & NSWindowStyleMaskFullSizeContentView) != 0) bits |= 16;
        if ([window standardWindowButton:NSWindowCloseButton] != nil) bits |= 32;
        if ([window standardWindowButton:NSWindowMiniaturizeButton] != nil) bits |= 64;
        if ([window standardWindowButton:NSWindowZoomButton] != nil) bits |= 128;
        if ([window titleVisibility] == NSWindowTitleHidden) bits |= 256;
        return bits;
    }
}
*/
import "C"
import (
	"encoding/json"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func inspectNativeWindow(window application.Window) (string, error) {
	if window == nil {
		return "{}", nil
	}
	bits := int(C.inspectWindowButtons(window.NativeWindow()))
	result := map[string]bool{
		"titled":                  bits&1 != 0,
		"closable":                bits&2 != 0,
		"miniaturizable":          bits&4 != 0,
		"resizable":               bits&8 != 0,
		"fullSizeContentView":     bits&16 != 0,
		"closeButtonObject":       bits&32 != 0,
		"miniaturizeButtonObject": bits&64 != 0,
		"zoomButtonObject":        bits&128 != 0,
		"titleHidden":             bits&256 != 0,
	}
	data, err := json.Marshal(result)
	return string(data), err
}

var _ = unsafe.Pointer(nil)
