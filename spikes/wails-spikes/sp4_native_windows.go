//go:build windows && !server

package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/sys/windows"
)

var (
	sp4User32           = windows.NewLazySystemDLL("user32.dll")
	procSendMessageWSP4 = sp4User32.NewProc("SendMessageW")
)

func requestNativeClose(window application.Window) {
	if window != nil {
		procSendMessageWSP4.Call(uintptr(window.NativeWindow()), 0x0010, 0, 0)
	}
}

func requestNativeQuit() {
}
