package app

import (
	"sync"
	"sync/atomic"
	"testing"
)

func TestEarlyFocusRequestIsDelivered(t *testing.T) {
	var f focusRequests
	var focused atomic.Int32
	f.request()
	f.publish(func() { focused.Add(1) })
	f.request()
	if focused.Load() != 2 {
		t.Fatal("early launch lost")
	}
}
func TestFocusPublicationRace(t *testing.T) {
	for range 50 {
		var f focusRequests
		var focused atomic.Int32
		var wg sync.WaitGroup
		wg.Go(f.request)
		wg.Go(func() { f.publish(func() { focused.Add(1) }) })
		wg.Wait()
		if focused.Load() != 1 {
			t.Fatal("focus request lost or duplicated")
		}
	}
}
