package app

import (
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"saffron/internal/apperr"
	"saffron/internal/appstate"
	"saffron/internal/document"
	"saffron/internal/history"
	"saffron/internal/market"
	"saffron/internal/netproxy"
	"saffron/internal/platform"
	"saffron/internal/plugin"
	"saffron/internal/settings"
	"saffron/internal/store"
	"saffron/internal/workspace"
)

func Run(frontend, builtin fs.FS, version string) error {
	config, err := configDir()
	if err != nil {
		return err
	}
	if err = os.MkdirAll(config, 0700); err != nil {
		return err
	}
	logger := slog.New(slog.NewTextHandler(&rotatingLog{path: filepath.Join(config, "logs", "saffron.log"), limit: 5 * 1024 * 1024}, nil))
	slog.SetDefault(logger)
	logger.Info("process started", "os", runtime.GOOS)
	s := &windowService{windows: map[string]pluginWindow{}, notices: []Notice{}, logger: logger}
	mux := http.NewServeMux()
	var main *application.WebviewWindow
	devtoolsEnabled := devtoolsRequested(os.Args[1:])
	var focus focusRequests
	var cleanup func()
	s.lifecycle = newLifecycle(3*time.Second, func() { s.app.Event.Emit("app:flush", map[string]any{}) }, func(origin string) {
		s.closePlugins()
		if origin == "application-quit" {
			s.app.Quit()
		} else {
			main.Close()
		}
	})
	s.app = application.New(application.Options{
		Name: "Saffron", Description: "Saffron", Logger: logger, Assets: application.AssetOptions{Handler: mux},
		Mac: application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
		SingleInstance: &application.SingleInstanceOptions{UniqueID: "app.saffron.desktop", OnSecondInstanceLaunch: func(application.SecondInstanceData) {
			focus.request()
		}},
		ShouldQuit: func() bool { return s.lifecycle.request("application-quit") },
		OnShutdown: func() {
			if cleanup != nil {
				cleanup()
			}
		},
	})
	result, err := store.Open(filepath.Join(config, "saffron.db"))
	if err != nil {
		return startupFailure(s, err)
	}
	defer result.DB.Close()
	if result.Reset {
		s.notices = append(s.notices, Notice{"error", "数据库已损坏，设置与应用状态已重置", result.BackupPath})
	}
	emit := func(name string, payload any) { s.app.Event.Emit(name, payload) }
	docs := document.New(emit)
	native := platform.New(platform.Dialogs{
		OpenExternal: s.app.Browser.OpenURL,
		Folder: func(title string) (string, error) {
			return s.app.Dialog.OpenFile().SetTitle(title).CanChooseFiles(false).CanChooseDirectories(true).AttachToWindow(main).PromptForSingleSelection()
		},
		Files: func(o platform.PickFilesOptions) ([]string, error) {
			dialog := s.app.Dialog.OpenFile().SetTitle(o.Title).CanChooseFiles(true).AttachToWindow(main)
			if len(o.Exts) > 0 {
				patterns := make([]string, len(o.Exts))
				for i, ext := range o.Exts {
					patterns[i] = "*." + ext
				}
				dialog.AddFilter("图片", strings.Join(patterns, ";"))
			}
			if o.Multiple {
				return dialog.PromptForMultipleSelection()
			}
			path, err := dialog.PromptForSingleSelection()
			if err != nil || path == "" {
				return []string{}, err
			}
			return []string{path}, nil
		},
	})
	ws := workspace.New(docs, native, emit)
	cleanup = func() { ws.Close() }
	plugins, err := plugin.New(result.DB, builtin, config, version, emit)
	if err != nil {
		return err
	}
	mux.Handle("/library/", ws.Handler())
	mux.Handle("/plugins/", plugins.Handler())
	mux.Handle("/", application.AssetFileServerFS(frontend))
	settingsSvc := settings.New(result.DB, emit)
	proxyTransport := netproxy.NewProxyTransport(settingsSvc, nil)
	updateClient := &http.Client{Transport: proxyTransport, Timeout: 30 * time.Second}
	marketClient := &http.Client{Transport: proxyTransport, Timeout: 120 * time.Second}
	updates := newUpdateController(s.app, settingsSvc, updateClient)
	s.app.RegisterService(application.NewService(&AppBinding{service: s, updates: updates}))
	s.app.RegisterService(application.NewService(workspace.NewBinding(ws)))
	s.app.RegisterService(application.NewService(document.NewBinding(docs)))
	s.app.RegisterService(application.NewService(history.NewBinding(history.New(docs))))
	s.app.RegisterService(application.NewService(settings.NewBinding(settingsSvc)))
	s.app.RegisterService(application.NewService(appstate.NewBinding(appstate.New(result.DB))))
	s.app.RegisterService(application.NewService(plugin.NewBinding(plugins)))
	marketSvc, err := market.New(plugins, version, plugins.APIVersion(), config, marketClient, emit)
	if err != nil {
		return err
	}
	s.app.RegisterService(application.NewService(market.NewBinding(marketSvc)))
	s.app.RegisterService(application.NewService(netproxy.NewBinding(netproxy.New(proxyTransport))))
	s.app.RegisterService(application.NewService(platform.NewBinding(native)))
	options := application.WebviewWindowOptions{Name: "main", Title: "Saffron", URL: "/", Width: 1440, Height: 900, MinWidth: 800, MinHeight: 600, BackgroundColour: application.NewRGB(241, 242, 244)}
	switch runtime.GOOS {
	case "darwin":
		options.Mac.TitleBar = application.MacTitleBarHiddenInset
	case "windows":
		options.Frameless = true
		options.Windows.WebView2CompositionHosting = true
	}
	main = s.app.Window.NewWithOptions(options)
	s.mu.Lock()
	s.main = main
	s.mu.Unlock()
	// The native implementation is created asynchronously by Run. Focus before
	// WindowRuntimeReady would silently do nothing and lose pending launches.
	main.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) {
		focus.publish(main.Focus)
		if devtoolsEnabled {
			if runtime.GOOS == "darwin" {
				native.OpenWebInspector(main.NativeWindow())
			} else {
				main.OpenDevTools()
			}
		}
	})
	main.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if !s.lifecycle.request("window-close") {
			e.Cancel()
		}
	})
	logger.Info("main window created")
	return s.app.Run()
}

func startupFailure(s *windowService, cause error) error {
	message := "无法打开应用数据"
	var appError *apperr.Error
	if errors.As(cause, &appError) && appError.Params["reason"] == "newer_version" {
		message = "数据由更新版本的 Saffron 创建"
	}
	s.logger.Error("startup failed", "error", cause)
	// Run the native event loop to display the error without opening an app window.
	s.lifecycle.mu.Lock()
	s.lifecycle.state = "closing"
	s.lifecycle.mu.Unlock()
	s.app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		s.app.Dialog.Error().SetTitle("Saffron").SetMessage(message).Show()
		s.app.Quit()
	})
	if err := s.app.Run(); err != nil {
		return err
	}
	return cause
}

func devtoolsRequested(args []string) bool {
	return slices.Contains(args, "--devtools")
}
