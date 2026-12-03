package platform

import (
	"os/exec"
	"runtime"
	"saffron/internal/apperr"
	"syscall"
	"unsafe"
)

var shell32 = syscall.NewLazyDLL("shell32.dll")
var user32 = syscall.NewLazyDLL("user32.dll")
var kernel32 = syscall.NewLazyDLL("kernel32.dll")

type fileOperation struct {
	Window    uintptr
	Operation uint32
	From      *uint16
	To        *uint16
	Flags     uint16
	Aborted   int32
	Mappings  uintptr
	Title     *uint16
}

func (s *Service) Trash(p string) error {
	from, e := syscall.UTF16FromString(p)
	if e != nil {
		return apperr.File(e)
	}
	from = append(from, 0)
	op := fileOperation{Operation: 3, From: &from[0], Flags: 0x40 | 0x10 | 0x400 | 0x04}
	r, _, _ := shell32.NewProc("SHFileOperationW").Call(uintptr(unsafe.Pointer(&op)))
	runtime.KeepAlive(from)
	if r != 0 || op.Aborted != 0 {
		return apperr.New(apperr.IO, "Windows recycle operation failed or cancelled")
	}
	return nil
}
func (s *Service) Reveal(p string) error {
	cmd := exec.Command("explorer.exe", "/select,"+p)
	if e := cmd.Start(); e != nil {
		return apperr.File(e)
	}
	go cmd.Wait()
	return nil
}
func openURL(u string) error {
	verb, _ := syscall.UTF16PtrFromString("open")
	target, e := syscall.UTF16PtrFromString(u)
	if e != nil {
		return apperr.New(apperr.Invalid, "invalid URL")
	}
	r, _, _ := shell32.NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(target)), 0, 0, 1)
	if r <= 32 {
		return apperr.New(apperr.IO, "cannot open external URL")
	}
	return nil
}
func (s *Service) WriteClipboard(c Clipboard) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	r, _, _ := user32.NewProc("OpenClipboard").Call(0)
	if r == 0 {
		return apperr.New(apperr.IO, "clipboard busy")
	}
	defer user32.NewProc("CloseClipboard").Call()
	r, _, _ = user32.NewProc("EmptyClipboard").Call()
	if r == 0 {
		return apperr.New(apperr.IO, "cannot empty clipboard")
	}
	text, e := syscall.UTF16FromString(c.Text)
	if e != nil {
		return apperr.New(apperr.Invalid, "clipboard text contains NUL")
	}
	raw := unsafe.Slice((*byte)(unsafe.Pointer(&text[0])), len(text)*2)
	if e = clipboardData(13, raw); e != nil {
		return e
	}
	if c.HTML != "" {
		name, _ := syscall.UTF16PtrFromString("HTML Format")
		format, _, _ := user32.NewProc("RegisterClipboardFormatW").Call(uintptr(unsafe.Pointer(name)))
		if format == 0 {
			return apperr.New(apperr.IO, "HTML clipboard format unavailable")
		}
		return clipboardData(format, append([]byte(cfHTML(c.HTML)), 0))
	}
	return nil
}
func clipboardData(format uintptr, data []byte) error {
	handle, _, _ := kernel32.NewProc("GlobalAlloc").Call(0x2, uintptr(len(data)))
	if handle == 0 {
		return apperr.New(apperr.IO, "clipboard allocation failed")
	}
	ptr, _, _ := kernel32.NewProc("GlobalLock").Call(handle)
	if ptr == 0 {
		kernel32.NewProc("GlobalFree").Call(handle)
		return apperr.New(apperr.IO, "clipboard memory unavailable")
	}
	copy(unsafe.Slice((*byte)(unsafe.Pointer(ptr)), len(data)), data)
	kernel32.NewProc("GlobalUnlock").Call(handle)
	r, _, _ := user32.NewProc("SetClipboardData").Call(format, handle)
	if r == 0 {
		kernel32.NewProc("GlobalFree").Call(handle)
		return apperr.New(apperr.IO, "clipboard write failed")
	}
	return nil
}
