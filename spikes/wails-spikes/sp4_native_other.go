//go:build server

package main

import "github.com/wailsapp/wails/v3/pkg/application"

func requestNativeClose(window application.Window) {
	if window != nil {
		window.Close()
	}
}

func requestNativeQuit() {
}
