package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

type SpikeService struct {
	app          *application.App
	window       application.Window
	secondWindow application.Window
	mode         string
	closeFile    string
	reportDir    string
	mu           sync.Mutex
	closeState   map[string]any
}

func (s *SpikeService) Ping(value string) string {
	return "pong:" + value
}

func (s *SpikeService) TriggerEvent(value string) string {
	s.app.Event.Emit("spike-event", value)
	return "emitted"
}

func (s *SpikeService) ReportJSON(name string, payload string) error {
	if name == "" || len(name) > 40 || filepath.Base(name) != name {
		return fmt.Errorf("invalid report name")
	}
	path := filepath.Join(s.reportDir, "saffron-"+name+".json")
	return os.WriteFile(path, []byte(payload), 0o600)
}

func (s *SpikeService) installCloseHook(window application.Window) {
	s.mu.Lock()
	s.closeState = map[string]any{"stage": "listening", "events": []map[string]any{}}
	s.mu.Unlock()
	window.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		s.mu.Lock()
		state := s.closeState
		if state == nil {
			state = map[string]any{"stage": "listening", "events": []map[string]any{}}
			s.closeState = state
		}
		stage, _ := state["stage"].(string)
		if stage == "ready-to-close" {
			state["stage"] = "closing"
			s.writeCloseStateLocked()
			s.mu.Unlock()
			return
		}
		state["stage"] = "cancelled-waiting-save"
		state["events"] = append(state["events"].([]map[string]any), map[string]any{
			"type": "cancelled", "at": time.Now().UTC().Format(time.RFC3339Nano),
		})
		s.writeCloseStateLocked()
		s.mu.Unlock()
		event.Cancel()
		s.app.Event.Emit("sp4-save-request", "save-and-close")
	})
}

func (s *SpikeService) SaveComplete() string {
	s.mu.Lock()
	if s.closeState == nil {
		s.closeState = map[string]any{"stage": "listening", "events": []map[string]any{}}
	}
	s.closeState["stage"] = "ready-to-close"
	s.closeState["events"] = append(s.closeState["events"].([]map[string]any), map[string]any{
		"type": "save-complete", "at": time.Now().UTC().Format(time.RFC3339Nano),
	})
	s.writeCloseStateLocked()
	window := s.window
	s.mu.Unlock()
	if window != nil {
		window.Close()
	}
	return "closing"
}

func (s *SpikeService) InspectWindow() string {
	value, err := inspectNativeWindow(s.window)
	if err != nil {
		return `{"error":"` + err.Error() + `"}`
	}
	return value
}

func (s *SpikeService) RequestClose() string {
	if s.window != nil {
		s.window.Close()
	}
	return "requested"
}

func (s *SpikeService) writeCloseStateLocked() {
	data, err := json.MarshalIndent(s.closeState, "", "  ")
	if err == nil {
		_ = os.WriteFile(s.closeFile, data, 0o600)
	}
}
