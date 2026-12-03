package app

import "sync"

// focusRequests remembers second launches that arrive before window creation.
type focusRequests struct {
	mu      sync.Mutex
	focus   func()
	pending bool
}

func (f *focusRequests) request() {
	f.mu.Lock()
	focus := f.focus
	if focus == nil {
		f.pending = true
	}
	f.mu.Unlock()
	if focus != nil {
		focus()
	}
}
func (f *focusRequests) publish(focus func()) {
	f.mu.Lock()
	f.focus = focus
	pending := f.pending
	f.pending = false
	f.mu.Unlock()
	if pending {
		focus()
	}
}
