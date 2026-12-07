package app

import (
	"sync"
	"testing"

	"saffron/internal/apperr"
)

func TestClosingRejectsLatePluginWindows(t *testing.T) {
	// With no native application attached, any accidental window creation panics.
	s := &windowService{windows: map[string]pluginWindow{}}
	s.closePlugins()
	binding := &AppBinding{service: s, updates: &updateController{current: "dev"}}
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() {
			_, err := binding.OpenPluginWindow("saffron.quick-publish", "cards", "便捷发布")
			if apperr.CodeOf(err) != apperr.Code("locked") {
				t.Errorf("late window should be locked: %v", err)
			}
		})
	}
	wg.Wait()
}
