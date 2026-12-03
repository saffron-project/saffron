package store

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReviewCorruptSideFilesKept(t *testing.T) {
	path := filepath.Join(t.TempDir(), "saffron.db")
	for _, tail := range []string{"", "-wal", "-shm"} {
		os.WriteFile(path+tail, []byte("not database"+tail), 0600)
	}
	r, e := Open(path)
	if e != nil {
		t.Fatal(e)
	}
	if r.DB != nil {
		defer r.DB.Close()
	}
	for _, tail := range []string{"", "-wal", "-shm"} {
		data, e := os.ReadFile(path + tail + r.BackupPath[len(path):])
		t.Log(tail, string(data), e)
		if e != nil {
			t.Errorf("missing backup %s", tail)
		}
	}
}
