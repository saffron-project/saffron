//go:build windows

package nativecap

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"os/exec"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	foDelete          = 3
	fofSilent         = 0x0004
	fofNoConfirmation = 0x0010
	fofAllowUndo      = 0x0040
	fofNoErrorUI      = 0x0400

	cfUnicodeText = 13
	gmemMoveable  = 0x0002
)

type shFileOpStruct struct {
	hwnd                  uintptr
	wFunc                 uint32
	pFrom                 *uint16
	pTo                   *uint16
	fFlags                uint16
	fAnyOperationsAborted int32
	hNameMappings         uintptr
	lpszProgressTitle     *uint16
}

var (
	shell32  = windows.NewLazySystemDLL("shell32.dll")
	user32   = windows.NewLazySystemDLL("user32.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")

	procSHFileOperationW        = shell32.NewProc("SHFileOperationW")
	procRegisterClipboardFormat = user32.NewProc("RegisterClipboardFormatW")
	procOpenClipboard           = user32.NewProc("OpenClipboard")
	procCloseClipboard          = user32.NewProc("CloseClipboard")
	procEmptyClipboard          = user32.NewProc("EmptyClipboard")
	procSetClipboardData        = user32.NewProc("SetClipboardData")
	procGetClipboardData        = user32.NewProc("GetClipboardData")
	procGlobalAlloc             = kernel32.NewProc("GlobalAlloc")
	procGlobalLock              = kernel32.NewProc("GlobalLock")
	procGlobalUnlock            = kernel32.NewProc("GlobalUnlock")
	procGlobalSize              = kernel32.NewProc("GlobalSize")
)

// Trash uses SHFileOperationW with FOF_ALLOWUNDO. Despite its deprecated status,
// this is still the narrowest documented Win32 API that sends a file to the recycle bin.
func Trash(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	// SHFileOperationW expects a double-NUL-terminated path list.
	from16, err := windows.UTF16FromString(abs)
	if err != nil {
		return err
	}
	from16 = append(from16, 0)
	op := shFileOpStruct{
		wFunc:  foDelete,
		pFrom:  &from16[0],
		fFlags: fofAllowUndo | fofSilent | fofNoConfirmation | fofNoErrorUI,
	}
	ret, _, callErr := procSHFileOperationW.Call(uintptr(unsafe.Pointer(&op)))
	if ret != 0 {
		return fmt.Errorf("SHFileOperationW failed: code=%d err=%v", ret, callErr)
	}
	if op.fAnyOperationsAborted != 0 {
		return fmt.Errorf("trash operation aborted")
	}
	return nil
}

func WriteHTMLClipboard(html, plain string) error {
	cfHTMLName, err := windows.UTF16PtrFromString("HTML Format")
	if err != nil {
		return err
	}
	cfHTML, _, _ := procRegisterClipboardFormat.Call(uintptr(unsafe.Pointer(cfHTMLName)))
	if cfHTML == 0 {
		return fmt.Errorf("RegisterClipboardFormatW failed")
	}

	opened, _, err := procOpenClipboard.Call(0)
	if opened == 0 {
		return fmt.Errorf("OpenClipboard failed: %v", err)
	}
	defer procCloseClipboard.Call()
	if emptied, _, err := procEmptyClipboard.Call(); emptied == 0 {
		return fmt.Errorf("EmptyClipboard failed: %v", err)
	}

	if err := setClipboardData(uintptr(cfHTML), []byte(cfHTMLDocument(html)+"\x00")); err != nil {
		return err
	}
	utf16, err := windows.UTF16FromString(plain)
	if err != nil {
		return err
	}
	buf := bytes.Buffer{}
	_ = binary.Write(&buf, binary.LittleEndian, utf16)
	if err := setClipboardData(cfUnicodeText, buf.Bytes()); err != nil {
		return err
	}
	return nil
}

func cfHTMLDocument(html string) string {
	const before = "<html><body><!--StartFragment-->"
	const after = "<!--EndFragment--></body></html>"
	header := fmt.Sprintf("Version:0.9\r\nStartHTML:%010d\r\nEndHTML:%010d\r\nStartFragment:%010d\r\nEndFragment:%010d\r\n", 0, 0, 0, 0)
	startHTML := len(header)
	body := before + html + after
	startFragment := startHTML + len(before)
	endFragment := startFragment + len(html)
	endHTML := startHTML + len(body)
	return fmt.Sprintf("Version:0.9\r\nStartHTML:%010d\r\nEndHTML:%010d\r\nStartFragment:%010d\r\nEndFragment:%010d\r\n", startHTML, endHTML, startFragment, endFragment) + body
}

func setClipboardData(format uintptr, data []byte) error {
	handle, _, err := procGlobalAlloc.Call(gmemMoveable, uintptr(len(data)))
	if handle == 0 {
		return fmt.Errorf("GlobalAlloc failed: %v", err)
	}
	locked, _, err := procGlobalLock.Call(handle)
	if locked == 0 {
		return fmt.Errorf("GlobalLock failed: %v", err)
	}
	copy(unsafe.Slice((*byte)(unsafe.Pointer(locked)), len(data)), data)
	procGlobalUnlock.Call(handle)
	if set, _, err := procSetClipboardData.Call(format, handle); set == 0 {
		return fmt.Errorf("SetClipboardData(%d) failed: %v", format, err)
	}
	return nil
}

func Reveal(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	// Explorer exits immediately after handing off to the existing shell process,
	// so Start is the correct non-blocking behavior here.
	cmd := exec.Command("explorer.exe", "/select,"+abs)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}
