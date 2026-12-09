package app

import (
	"context"
	"encoding/base64"
	"net/http"
	"os"
	"runtime"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/endpoint"
	"saffron/internal/apperr"
)

// version and updatePublicKey are injected by release packaging with ldflags.
// updatePublicKey is the base64-encoded SPKI DER form of the Ed25519 key.
var version = "dev"
var updatePublicKey = ""

const updateManifestURL = "https://github.com/saffron-project/saffron/releases/latest/download/update.json"

type UpdateStatus struct {
	Supported      bool            `json:"supported"`
	Reason         string          `json:"reason,omitempty"`
	CurrentVersion string          `json:"currentVersion"`
	State          string          `json:"state"`
	Version        string          `json:"version,omitempty"`
	Notes          string          `json:"notes,omitempty"`
	Progress       *UpdateProgress `json:"progress,omitempty"`
	Error          string          `json:"error,omitempty"`
}

type UpdateProgress struct {
	Written int64   `json:"written"`
	Total   int64   `json:"total"`
	Rate    float64 `json:"rate"`
}

type updateController struct {
	updater   *updater.Updater
	supported bool
	reason    string
	current   string
	mu        sync.RWMutex
	release   *updater.Release
	progress  *UpdateProgress
	lastError string
}

func updateSupportFor(goos, current, publicKey, appimage string) (bool, string) {
	publicKey = strings.TrimSpace(publicKey)
	if current == "" || current == "dev" {
		return false, "development"
	}
	if publicKey == "" {
		return false, "unsigned-build"
	}
	if goos == "linux" && appimage == "" {
		return false, "linux-package"
	}
	return true, ""
}

func newUpdateController(a *application.App, clients ...*http.Client) *updateController {
	c := &updateController{current: version}
	c.supported, c.reason = updateSupportFor(runtime.GOOS, version, updatePublicKey, os.Getenv("APPIMAGE"))
	if !c.supported {
		return c
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(updatePublicKey))
	if err != nil {
		c.supported, c.reason = false, "unsigned-build"
		return c
	}
	config := endpoint.Config{URL: updateManifestURL, Channel: "stable"}
	if len(clients) > 0 {
		config.HTTPClient = clients[0]
	}
	provider, err := endpoint.New(config)
	if err != nil {
		c.supported, c.reason = false, "unsigned-build"
		return c
	}
	if err = a.Updater.Init(updater.Config{
		CurrentVersion: version,
		Providers:      []updater.Provider{provider},
		PublicKey:      key,
		Channel:        "stable",
		Window:         updater.WindowNone,
	}); err != nil {
		c.supported, c.reason = false, "unsigned-build"
		return c
	}
	c.updater = a.Updater
	c.observe(a)
	return c
}

func (c *updateController) observe(a *application.App) {
	a.Event.On(updater.EventCheckStarted, func(*application.CustomEvent) {
		c.mu.Lock()
		c.lastError = ""
		c.progress = nil
		c.mu.Unlock()
	})
	a.Event.On(updater.EventUpdateAvailable, func(e *application.CustomEvent) {
		if rel, ok := e.Data.(*updater.Release); ok {
			c.mu.Lock()
			c.release = rel
			c.lastError = ""
			c.mu.Unlock()
		}
	})
	a.Event.On(updater.EventNoUpdate, func(*application.CustomEvent) {
		c.mu.Lock()
		c.release = nil
		c.progress = nil
		c.lastError = ""
		c.mu.Unlock()
	})
	a.Event.On(updater.EventDownloadProgress, func(e *application.CustomEvent) {
		var p updater.Progress
		switch value := e.Data.(type) {
		case updater.Progress:
			p = value
		case *updater.Progress:
			p = *value
		default:
			return
		}
		c.mu.Lock()
		c.progress = &UpdateProgress{Written: p.Written, Total: p.Total, Rate: p.Rate}
		c.mu.Unlock()
	})
	a.Event.On(updater.EventUpdateReady, func(e *application.CustomEvent) {
		if rel, ok := e.Data.(*updater.Release); ok {
			c.mu.Lock()
			c.release = rel
			c.progress = nil
			c.lastError = ""
			c.mu.Unlock()
		}
	})
	a.Event.On(updater.EventError, func(e *application.CustomEvent) {
		var info updater.ErrorInfo
		switch value := e.Data.(type) {
		case updater.ErrorInfo:
			info = value
		case *updater.ErrorInfo:
			info = *value
		default:
			return
		}
		c.mu.Lock()
		c.lastError = info.Message
		c.mu.Unlock()
	})
}

func (c *updateController) status() UpdateStatus {
	c.mu.RLock()
	release := c.release
	progress := c.progress
	lastError := c.lastError
	c.mu.RUnlock()
	state := "unsupported"
	if c.supported && c.updater != nil {
		state = string(c.updater.State())
	}
	result := UpdateStatus{
		Supported:      c.supported,
		Reason:         c.reason,
		CurrentVersion: c.current,
		State:          state,
		Progress:       progress,
		Error:          lastError,
	}
	if release != nil {
		result.Version = release.Version
		result.Notes = release.Notes
	}
	return result
}

func (c *updateController) require() error {
	if !c.supported || c.updater == nil {
		return apperr.New(apperr.Unsupported, "application update is not supported by this installation")
	}
	return nil
}

func (c *updateController) check(ctx context.Context) (UpdateStatus, error) {
	if err := c.require(); err != nil {
		return c.status(), err
	}
	release, err := c.updater.Check(context.WithoutCancel(ctx))
	c.mu.Lock()
	if err != nil {
		c.lastError = err.Error()
	} else if release == nil {
		c.release = nil
		c.progress = nil
		c.lastError = ""
	} else {
		c.release = release
		c.progress = nil
		c.lastError = ""
	}
	c.mu.Unlock()
	return c.status(), err
}

func (c *updateController) download(ctx context.Context) (UpdateStatus, error) {
	if err := c.require(); err != nil {
		return c.status(), err
	}
	err := c.updater.DownloadAndInstall(context.WithoutCancel(ctx))
	c.mu.Lock()
	if err != nil {
		c.lastError = err.Error()
	} else {
		c.progress = nil
		c.lastError = ""
	}
	c.mu.Unlock()
	return c.status(), err
}

func (c *updateController) restart(ctx context.Context) error {
	if err := c.require(); err != nil {
		return err
	}
	return c.updater.Restart(context.WithoutCancel(ctx))
}
