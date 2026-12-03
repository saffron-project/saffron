package app

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
)

// rotatingLog keeps three prior files. Open only while holding mu so Windows
// can rename the old file after its handle has closed.
type rotatingLog struct {
	mu    sync.Mutex
	path  string
	limit int64
}

func (l *rotatingLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(l.path), 0700); err != nil {
		return 0, err
	}
	st, err := os.Stat(l.path)
	if err != nil && !os.IsNotExist(err) {
		return 0, err
	}
	if st != nil && st.Size()+int64(len(p)) > l.limit {
		if err := os.Remove(l.path + ".3"); err != nil && !os.IsNotExist(err) {
			return 0, err
		}
		for i := 2; i >= 1; i-- {
			if err := os.Rename(fmt.Sprintf("%s.%d", l.path, i), fmt.Sprintf("%s.%d", l.path, i+1)); err != nil && !os.IsNotExist(err) {
				return 0, err
			}
		}
		if err := os.Rename(l.path, l.path+".1"); err != nil {
			return 0, err
		}
	}
	f, err := os.OpenFile(l.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return 0, err
	}
	n, writeErr := f.Write(p)
	return n, firstError(writeErr, f.Close())
}
func firstError(a, b error) error {
	if a != nil {
		return a
	}
	return b
}

var _ io.Writer = (*rotatingLog)(nil)
