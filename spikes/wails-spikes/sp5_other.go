//go:build (!darwin && !windows) || server

package main

import "github.com/wailsapp/wails/v3/pkg/application"

func inspectNativeWindow(window application.Window) (string, error) {
	return "{}", nil
}
