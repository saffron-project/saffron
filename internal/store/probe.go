package store

import (
	"database/sql"
	"errors"
	"fmt"
	"io"
	sqlite "modernc.org/sqlite"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"time"
)

// SQLite may recover or remove WAL/SHM even while querying PRAGMAs. Diagnose a
// private copy first so damaged originals remain byte-for-byte untouched.
func probeExisting(path string) (bool, error) {
	if _, err := os.Stat(path); os.IsNotExist(err) {
		return false, nil
	} else if err != nil {
		return false, apperr.File(err)
	}
	dir, err := os.MkdirTemp(filepath.Dir(path), ".saffron-probe-")
	if err != nil {
		return false, apperr.File(err)
	}
	defer os.RemoveAll(dir)
	target := filepath.Join(dir, "probe.db")
	for _, tail := range []string{"", "-wal", "-shm"} {
		src, err := os.Open(path + tail)
		if os.IsNotExist(err) && tail != "" {
			continue
		}
		if err != nil {
			return false, apperr.File(err)
		}
		dst, err := os.OpenFile(target+tail, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			src.Close()
			return false, apperr.File(err)
		}
		_, err = io.Copy(dst, src)
		src.Close()
		if err == nil {
			err = dst.Sync()
		}
		ce := dst.Close()
		if err == nil {
			err = ce
		}
		if err != nil {
			return false, apperr.File(err)
		}
	}
	d, err := sql.Open("sqlite", target)
	if err != nil {
		return false, apperr.File(err)
	}
	defer d.Close()
	d.SetMaxOpenConns(1)
	var version int
	err = d.QueryRow("PRAGMA user_version").Scan(&version)
	if err == nil && version > latestMigration {
		return false, newerVersion()
	}
	var check string
	if err == nil {
		err = d.QueryRow("PRAGMA quick_check").Scan(&check)
		if err == nil && check != "ok" {
			return true, nil
		}
	}
	if err == nil {
		return false, nil
	}
	var se *sqlite.Error
	if errors.As(err, &se) && (se.Code()&255 == 11 || se.Code()&255 == 26) {
		return true, nil
	}
	return false, apperr.File(err)
}

// Roll back partial backup moves on failure; no reset is allowed until every
// original family member has been preserved. The injectable rename tests this.
func backupFamily(path string, rename func(string, string) error) (string, error) {
	suffix := ".corrupt-" + time.Now().UTC().Format("20060102T150405.000000000")
	moved := []string{}
	for _, tail := range []string{"", "-wal", "-shm"} {
		if _, err := os.Lstat(path + tail); os.IsNotExist(err) {
			continue
		} else if err != nil {
			return "", apperr.File(err)
		}
		if err := rename(path+tail, path+tail+suffix); err != nil {
			for i := len(moved) - 1; i >= 0; i-- {
				t := moved[i]
				if rollback := rename(path+t+suffix, path+t); rollback != nil {
					return "", apperr.Wrap(apperr.IO, "backup move and rollback failed", fmt.Errorf("move: %v; rollback: %w", err, rollback))
				}
			}
			return "", apperr.File(err)
		}
		moved = append(moved, tail)
	}
	return path + suffix, nil
}
