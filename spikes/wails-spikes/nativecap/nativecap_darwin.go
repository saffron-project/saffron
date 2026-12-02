//go:build darwin

package nativecap

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework Foundation -framework AppKit
#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <stdlib.h>

static char *copyNSError(NSError *error) {
    if (error == nil) return NULL;
    return strdup([[error localizedDescription] UTF8String]);
}

static int trashFileNative(const char *path, char **err) {
    @autoreleasepool {
        NSString *p = [NSString stringWithUTF8String:path];
        NSURL *url = [NSURL fileURLWithPath:p];
        NSError *error = nil;
        BOOL ok = [[NSFileManager defaultManager] trashItemAtURL:url resultingItemURL:nil error:&error];
        if (!ok) {
            *err = copyNSError(error);
            return 0;
        }
        return 1;
    }
}

static int writeHTMLClipboardNative(const char *html, const char *plain, char **err) {
    @autoreleasepool {
        NSString *h = [NSString stringWithUTF8String:html];
        NSString *t = [NSString stringWithUTF8String:plain];
        NSPasteboard *pb = [NSPasteboard generalPasteboard];
        [pb clearContents];
        BOOL htmlOK = [pb setString:h forType:NSPasteboardTypeHTML];
        BOOL textOK = [pb setString:t forType:NSPasteboardTypeString];
        if (!htmlOK || !textOK) {
            *err = strdup("pasteboard rejected html or text representation");
            return 0;
        }
        return 1;
    }
}

static int revealFileNative(const char *path, char **err) {
    @autoreleasepool {
        NSString *p = [NSString stringWithUTF8String:path];
        NSURL *url = [NSURL fileURLWithPath:p];
        if (![[NSFileManager defaultManager] fileExistsAtPath:p]) {
            *err = strdup("file does not exist");
            return 0;
        }
        [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[url]];
        return 1;
    }
}
*/
import "C"
import (
	"errors"
	"unsafe"
)

func Trash(path string) error {
	cPath := C.CString(path)
	defer C.free(unsafe.Pointer(cPath))
	var cErr *C.char
	if C.trashFileNative(cPath, &cErr) == 0 {
		defer C.free(unsafe.Pointer(cErr))
		if cErr != nil {
			return errors.New(C.GoString(cErr))
		}
		return errors.New("trash failed")
	}
	return nil
}

func WriteHTMLClipboard(html, plain string) error {
	var cErr *C.char
	cHTML := C.CString(html)
	cPlain := C.CString(plain)
	defer C.free(unsafe.Pointer(cHTML))
	defer C.free(unsafe.Pointer(cPlain))
	if C.writeHTMLClipboardNative(cHTML, cPlain, &cErr) == 0 {
		defer C.free(unsafe.Pointer(cErr))
		if cErr != nil {
			return errors.New(C.GoString(cErr))
		}
		return errors.New("write html clipboard failed")
	}
	return nil
}

func Reveal(path string) error {
	var cErr *C.char
	cPath := C.CString(path)
	defer C.free(unsafe.Pointer(cPath))
	if C.revealFileNative(cPath, &cErr) == 0 {
		defer C.free(unsafe.Pointer(cErr))
		if cErr != nil {
			return errors.New(C.GoString(cErr))
		}
		return errors.New("reveal failed")
	}
	return nil
}
