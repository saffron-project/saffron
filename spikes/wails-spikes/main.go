package main

import (
	"embed"
	"log"
	"net/http"
	"os"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed testdata/plugin-worker.js
var pluginWorkerSource string

func init() {
	application.RegisterEvent[string]("spike-event")
	application.RegisterEvent[string]("sp6-cross-window")
	application.RegisterEvent[string]("sp4-save-request")
}

func main() {
	service := &SpikeService{
		mode:      getenv("SPIKE_MODE", "sp2"),
		closeFile: getenv("SPIKE_CLOSE_LOG", "/tmp/saffron-sp4-close.json"),
		reportDir: getenv("SPIKE_REPORT_DIR", "/tmp"),
	}

	app := application.New(application.Options{
		Name:        "saffron-spikes",
		Description: "Temporary Wails capability spike",
		ShouldQuit:  service.shouldQuit,
		Services: []application.Service{
			application.NewService(service),
		},
		Assets: application.AssetOptions{
			Handler: spikeAssetHandler{fallback: application.AssetFileServerFS(assets)},
		},
		Server: application.ServerOptions{
			Host: "127.0.0.1",
			Port: 18765,
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})
	service.app = app

	mode := service.mode
	if mode == "sp6" {
		first := app.Window.NewWithOptions(application.WebviewWindowOptions{
			Title: "SP6 one", Width: 700, Height: 500, URL: "/?window=one",
		})
		second := app.Window.NewWithOptions(application.WebviewWindowOptions{
			Title: "SP6 two", Width: 700, Height: 500, URL: "/?window=two",
		})
		service.window = first
		service.secondWindow = second
	} else {
		options := application.WebviewWindowOptions{
			Title: "Saffron spikes", Width: 900, Height: 650, URL: "/?mode=" + mode,
		}
		if mode == "sp5" {
			options.Frameless = true
			options.Windows = application.WindowsWindow{
				WebView2CompositionHosting: true,
			}
			options.Mac = application.MacWindow{
				InvisibleTitleBarHeight: 44,
				Backdrop:                application.MacBackdropTranslucent,
				TitleBar:                application.MacTitleBarHiddenInset,
			}
		}
		window := app.Window.NewWithOptions(options)
		service.window = window
		if mode == "sp4" {
			service.installCloseHook(window)
		}
	}

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

type spikeAssetHandler struct {
	fallback http.Handler
}

func (h spikeAssetHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/plugins/test/worker.js" {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("X-Spike-Plugin-Route", "true")
		_, _ = w.Write([]byte(pluginWorkerSource))
		return
	}
	h.fallback.ServeHTTP(w, r)
}

func getenv(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func emit(app *application.App, name, value string) {
	app.Event.Emit(name, value)
}

var _ = events.Common.WindowClosing
