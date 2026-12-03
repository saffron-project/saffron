//go:build darwin && cgo

package platform

/*
#cgo CFLAGS: -x objective-c
#cgo LDFLAGS: -framework AppKit -framework Foundation
#include <stdlib.h>
int saffron_trash(const char *path);
int saffron_reveal(const char *path);
int saffron_clipboard(const char *text,const char *html);
int saffron_open(const char *url);
*/
import "C"
import (
	"saffron/internal/apperr"
	"unsafe"
)

func nativeString(s string) (*C.char, func()) {
	p := C.CString(s)
	return p, func() { C.free(unsafe.Pointer(p)) }
}
func nativeResult(n C.int) error {
	if n == 0 {
		return apperr.New(apperr.IO, "native operation failed")
	}
	return nil
}
func (s *Service) Trash(path string) error {
	p, f := nativeString(path)
	defer f()
	return nativeResult(C.saffron_trash(p))
}
func (s *Service) Reveal(path string) error {
	p, f := nativeString(path)
	defer f()
	return nativeResult(C.saffron_reveal(p))
}
func (s *Service) WriteClipboard(c Clipboard) error {
	p, f := nativeString(c.Text)
	defer f()
	h, g := nativeString(c.HTML)
	defer g()
	return nativeResult(C.saffron_clipboard(p, h))
}
func openURL(raw string) error {
	p, f := nativeString(raw)
	defer f()
	return nativeResult(C.saffron_open(p))
}
