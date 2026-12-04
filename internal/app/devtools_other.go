//go:build !darwin || !cgo || !private_mac_apis || (production && !devtools)

package app

import "github.com/wailsapp/wails/v3/pkg/application"

func openDevtools(window *application.WebviewWindow) {
	window.OpenDevTools()
}
