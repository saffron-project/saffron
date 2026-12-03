package app

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestCloseAndQuitShareOneFlush(t *testing.T) {
	var emitted, finished atomic.Int32
	var got string
	l := newLifecycle(time.Hour, func() { emitted.Add(1) }, func(origin string) { got = origin; finished.Add(1) })
	if l.request("window-close") || l.request("application-quit") {
		t.Fatal("must cancel during flush")
	}
	l.done()
	l.done()
	if emitted.Load() != 1 || finished.Load() != 1 || got != "window-close" || !l.request("application-quit") {
		t.Fatal("invalid shutdown transition")
	}
}

func TestTimeoutAndFlushDoneRace(t *testing.T) {
	var finished atomic.Int32
	done := make(chan struct{}, 1)
	l := newLifecycle(time.Millisecond, func() {}, func(string) { finished.Add(1); done <- struct{}{} })
	l.request("application-quit")
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(l.done)
	}
	wg.Wait()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("shutdown did not complete")
	}
	if finished.Load() != 1 {
		t.Fatal("shutdown completed twice")
	}
}

func TestSynchronousFlushReply(t *testing.T) {
	var l *lifecycle
	var completed bool
	l = newLifecycle(time.Hour, func() { l.done() }, func(string) { completed = true })
	l.request("application-quit")
	if !completed {
		t.Fatal("synchronous reply must finish")
	}
}
