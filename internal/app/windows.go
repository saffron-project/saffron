package app

import (
	"context"
	"log/slog"
	"net/url"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"saffron/internal/apperr"
)

type WindowInfo struct {
	WindowID string `json:"windowId"`
	PluginID string `json:"pluginId"`
	ViewID   string `json:"viewId"`
}

type Notice struct {
	Level  string `json:"level"`
	Title  string `json:"title"`
	Detail string `json:"detail,omitempty"`
}

type pluginWindow struct {
	info   WindowInfo
	window *application.WebviewWindow
}

type AppBinding struct {
	service *windowService
	updates *updateController
}

type windowService struct {
	mu        sync.Mutex
	app       *application.App
	main      *application.WebviewWindow
	windows   map[string]pluginWindow
	notices   []Notice
	lifecycle *lifecycle
	logger    *slog.Logger
	ready     sync.Once
	closing   bool
}

func (a *AppBinding) OpenPluginWindow(pluginID, viewID, title string) (WindowInfo, error) {
	if pluginID == "" || viewID == "" {
		return WindowInfo{}, apperr.New(apperr.Code("invalid"), "plugin and view IDs are required")
	}
	s := a.service
	id := pluginID + "/" + viewID
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		return WindowInfo{}, apperr.New(apperr.Code("locked"), "application is closing")
	}
	if existing, ok := s.windows[id]; ok {
		s.mu.Unlock()
		existing.window.Focus()
		return existing.info, nil
	}
	info := WindowInfo{id, pluginID, viewID}
	q := url.Values{"window": {"plugin"}, "plugin": {pluginID}, "view": {viewID}, "windowId": {id}}
	w := s.app.Window.NewWithOptions(application.WebviewWindowOptions{Name: id, Title: title, URL: "/?" + q.Encode(), Width: 420, Height: 640, MinWidth: 320, MinHeight: 400})
	s.windows[id] = pluginWindow{info, w}
	w.OnWindowEvent(events.Common.WindowClosing, func(*application.WindowEvent) {
		s.mu.Lock()
		delete(s.windows, id)
		s.mu.Unlock()
		s.app.Event.Emit("app:plugin-window-closed", info)
	})
	s.mu.Unlock()
	return info, nil
}

func (a *AppBinding) ClosePluginWindow(id string) error {
	s := a.service
	s.mu.Lock()
	w, ok := s.windows[id]
	s.mu.Unlock()
	if !ok {
		return apperr.New(apperr.Code("not_found"), "plugin window does not exist")
	}
	w.window.Close()
	return nil
}

func (s *windowService) mainWindow() *application.WebviewWindow {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.main
}

func (a *AppBinding) MinimiseMainWindow() {
	if w := a.service.mainWindow(); w != nil {
		w.Minimise()
	}
}

func (a *AppBinding) ToggleMaximiseMainWindow() {
	if w := a.service.mainWindow(); w != nil {
		w.ToggleMaximise()
	}
}

func (a *AppBinding) CloseMainWindow() {
	if w := a.service.mainWindow(); w != nil {
		w.Close()
	}
}

func (a *AppBinding) UpdateStatus() UpdateStatus {
	return a.updates.status()
}

func (a *AppBinding) CheckUpdate() (UpdateStatus, error) {
	return a.updates.check(context.Background())
}

func (a *AppBinding) DownloadUpdate() (UpdateStatus, error) {
	return a.updates.download(context.Background())
}

func (a *AppBinding) RestartUpdate() error {
	return a.updates.restart(context.Background())
}

func (a *AppBinding) FlushDone() { a.service.lifecycle.done() }
func (a *AppBinding) MarkReady() {
	a.service.ready.Do(func() { a.service.logger.Info("article ready for input") })
}
func (a *AppBinding) ConsumeNotices() []Notice {
	s := a.service
	s.mu.Lock()
	defer s.mu.Unlock()
	result := s.notices
	s.notices = []Notice{}
	return result
}

func (s *windowService) closePlugins() {
	s.mu.Lock()
	s.closing = true
	windows := make([]*application.WebviewWindow, 0, len(s.windows))
	for _, w := range s.windows {
		windows = append(windows, w.window)
	}
	s.mu.Unlock()
	for _, w := range windows {
		w.Close()
	}
}
