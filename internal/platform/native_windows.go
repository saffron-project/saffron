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

type comGUID struct {
	A    uint32
	B, C uint16
	D    [8]byte
}
type comObject struct{ table *[23]uintptr }

func (o *comObject) call(index int, args ...uintptr) uintptr {
	r, _, _ := syscall.SyscallN(o.table[index], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	return r
}
func failedHR(r uintptr) bool { return int32(uint32(r)) < 0 }
func (s *Service) Trash(p string) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	ole := syscall.NewLazyDLL("ole32.dll")
	hr, _, _ := ole.NewProc("CoInitializeEx").Call(0, 2)
	if failedHR(hr) {
		return apperr.New(apperr.Unsupported, "recycle COM apartment unavailable")
	}
	defer ole.NewProc("CoUninitialize").Call()
	clsid := comGUID{0x3ad05575, 0x8857, 0x4850, [8]byte{0x92, 0x77, 0x11, 0xb8, 0x5b, 0xdb, 0x8e, 0x09}}
	iid := comGUID{0x947aab5f, 0x0a5c, 0x4c13, [8]byte{0xb4, 0xd6, 0x4b, 0xf7, 0x83, 0x6f, 0xc9, 0xf8}}
	var operation *comObject
	hr, _, _ = ole.NewProc("CoCreateInstance").Call(uintptr(unsafe.Pointer(&clsid)), 0, 1, uintptr(unsafe.Pointer(&iid)), uintptr(unsafe.Pointer(&operation)))
	if failedHR(hr) || operation == nil {
		return apperr.New(apperr.Unsupported, "recycle operation unavailable")
	}
	defer operation.call(2)
	// RECYCLEONDELETE forbids a permanent-delete fallback; EARLYFAILURE stops
	// immediately if the target cannot be recycled. All supported Wails Windows
	// versions include these flags (introduced in Windows 8).
	if failedHR(operation.call(5, 0x00080000|0x00100000|0x0400|0x0010|0x0004)) {
		return apperr.New(apperr.Unsupported, "recycling is unavailable")
	}
	name, err := syscall.UTF16PtrFromString(p)
	if err != nil {
		return apperr.File(err)
	}
	shellIID := comGUID{0x43826d1e, 0xe718, 0x42ee, [8]byte{0xbc, 0x55, 0xa1, 0xe2, 0x61, 0xc3, 0x7b, 0xfe}}
	var item *comObject
	hr, _, _ = shell32.NewProc("SHCreateItemFromParsingName").Call(uintptr(unsafe.Pointer(name)), 0, uintptr(unsafe.Pointer(&shellIID)), uintptr(unsafe.Pointer(&item)))
	if failedHR(hr) || item == nil {
		return apperr.New(apperr.IO, "cannot resolve recycle item")
	}
	defer item.call(2)
	if failedHR(operation.call(18, uintptr(unsafe.Pointer(item)), 0)) || failedHR(operation.call(21)) {
		return apperr.New(apperr.Unsupported, "item could not be recycled")
	}
	var aborted int32
	if failedHR(operation.call(22, uintptr(unsafe.Pointer(&aborted)))) || aborted != 0 {
		return apperr.New(apperr.IO, "recycle operation aborted")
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
	class, _ := syscall.UTF16PtrFromString("STATIC")
	owner, _, _ := user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(class)), 0, 0, 0, 0, 0, 0, ^uintptr(2), 0, 0, 0)
	if owner == 0 {
		return apperr.New(apperr.IO, "clipboard owner window unavailable")
	}
	defer user32.NewProc("DestroyWindow").Call(owner)
	r, _, _ := user32.NewProc("OpenClipboard").Call(owner)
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
	if len(data) > 0 {
		kernel32.NewProc("RtlMoveMemory").Call(ptr, uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)))
	}
	kernel32.NewProc("GlobalUnlock").Call(handle)
	r, _, _ := user32.NewProc("SetClipboardData").Call(format, handle)
	if r == 0 {
		kernel32.NewProc("GlobalFree").Call(handle)
		return apperr.New(apperr.IO, "clipboard write failed")
	}
	return nil
}
