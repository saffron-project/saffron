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

func TestBackupFamilyRollsBackWhenSideFileMoveFails(t *testing.T) {
	path := filepath.Join(t.TempDir(), "saffron.db")
	for _, tail := range []string{"", "-wal", "-shm"} {
		if err := os.WriteFile(path+tail, []byte("original"+tail), 0600); err != nil {
			t.Fatal(err)
		}
	}
	_, err := backupFamily(path, func(from, to string) error {
		if from == path+"-wal" {
			return os.ErrPermission
		}
		return os.Rename(from, to)
	})
	if err == nil {
		t.Fatal("expected backup failure")
	}
	for _, tail := range []string{"", "-wal", "-shm"} {
		b, err := os.ReadFile(path + tail)
		if err != nil || string(b) != "original"+tail {
			t.Fatalf("original family lost: %s %q %v", tail, b, err)
		}
	}
	files, err := filepath.Glob(path + "*")
	if err != nil || len(files) != 3 {
		t.Fatalf("partial backup remains: %v %v", files, err)
	}
}
