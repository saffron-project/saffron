//go:build windows && !server

package main

import (
	"encoding/json"
	"fmt"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/sys/windows"
)

type winRect struct {
	left   int32
	top    int32
	right  int32
	bottom int32
}

var (
	sp5User32            = windows.NewLazySystemDLL("user32.dll")
	procGetWindowRectSp5 = sp5User32.NewProc("GetWindowRect")
	procSendMessageWSp5  = sp5User32.NewProc("SendMessageW")
)

const (
	wmNcHitTest = 0x0084
	htCaption   = 2
	htMinButton = 8
	htMaxButton = 9
	htClose     = 20
)

func hitTestAt(hwnd uintptr, x, y int32) uintptr {
	lparam := uintptr(uint32(uint16(x)) | uint32(uint16(y))<<16)
	ret, _, _ := procSendMessageWSp5.Call(hwnd, wmNcHitTest, 0, lparam)
	return ret
}

func inspectNativeWindow(window application.Window) (string, error) {
	if window == nil {
		return "{}", nil
	}
	hwnd := uintptr(window.NativeWindow())
	var rect winRect
	if ok, _, err := procGetWindowRectSp5.Call(hwnd, uintptr(unsafe.Pointer(&rect))); ok == 0 {
		return "{}", fmt.Errorf("GetWindowRect failed: %v", err)
	}
	y := rect.top + 22
	points := map[string]struct {
		x int32
		y int32
	}{
		"caption":  {(rect.left + rect.right) / 2, y},
		"minimize": {rect.right - 115, y},
		"maximize": {rect.right - 69, y},
		"close":    {rect.right - 23, y},
	}
	hits := map[string]uintptr{}
	for name, point := range points {
		hits[name] = hitTestAt(hwnd, point.x, point.y)
	}
	result := map[string]any{
		"framelessConfigured":          true,
		"compositionHostingConfigured": true,
		"hitCaption":                   hits["caption"],
		"hitMinimize":                  hits["minimize"],
		"hitMaximize":                  hits["maximize"],
		"hitClose":                     hits["close"],
		"captionIsNative":              hits["caption"] == htCaption,
		"minimizeIsNative":             hits["minimize"] == htMinButton,
		"maximizeIsNative":             hits["maximize"] == htMaxButton,
		"closeIsNative":                hits["close"] == htClose,
	}
	data, err := json.Marshal(result)
	return string(data), err
}
