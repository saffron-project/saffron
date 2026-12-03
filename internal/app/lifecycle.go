package app

import (
	"sync"
	"time"
)

// lifecycle joins native window-close and application-quit into one flush.
// Callbacks run outside the lock: FlushDone can arrive during the emit itself.
type lifecycle struct {
	mu      sync.Mutex
	state   string
	origin  string
	timer   *time.Timer
	emit    func()
	finish  func(string)
	timeout time.Duration
}

func newLifecycle(timeout time.Duration, emit func(), finish func(string)) *lifecycle {
	return &lifecycle{state: "running", timeout: timeout, emit: emit, finish: finish}
}

func (l *lifecycle) request(origin string) bool {
	l.mu.Lock()
	if l.state == "closing" {
		l.mu.Unlock()
		return true
	}
	if l.state == "flushing" {
		l.mu.Unlock()
		return false
	}
	l.state, l.origin = "flushing", origin
	l.timer = time.AfterFunc(l.timeout, l.done)
	l.mu.Unlock()
	l.emit()
	return false
}

func (l *lifecycle) done() {
	l.mu.Lock()
	if l.state != "flushing" {
		l.mu.Unlock()
		return
	}
	l.state = "closing"
	if l.timer != nil {
		l.timer.Stop()
	}
	origin := l.origin
	l.mu.Unlock()
	l.finish(origin)
}
