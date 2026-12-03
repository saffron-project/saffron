package store

import (
	"encoding/binary"
	"io"
	"os"
	"saffron/internal/apperr"
)

// Check page one's version before SQLite can create, recover or checkpoint side
// files. WAL frames are considered only through the last committed transaction.
func preflightVersion(path string) (int, error) {
	f, e := os.Open(path)
	if os.IsNotExist(e) {
		return 0, nil
	}
	if e != nil {
		return 0, apperr.File(e)
	}
	defer f.Close()
	head := make([]byte, 100)
	if _, e = io.ReadFull(f, head); e != nil {
		return 0, nil
	}
	if string(head[:16]) != "SQLite format 3\x00" {
		return 0, nil
	}
	version := int(binary.BigEndian.Uint32(head[60:64]))
	wal, e := os.Open(path + "-wal")
	if os.IsNotExist(e) {
		return version, nil
	}
	if e != nil {
		return 0, apperr.File(e)
	}
	defer wal.Close()
	wh := make([]byte, 32)
	if _, e = io.ReadFull(wal, wh); e != nil {
		return version, nil
	}
	magic := binary.BigEndian.Uint32(wh[:4])
	if magic != 0x377f0682 && magic != 0x377f0683 {
		return version, nil
	}
	size := int(binary.BigEndian.Uint32(wh[8:12]))
	if size < 512 || size > 65536 {
		return version, nil
	}
	page := make([]byte, size)
	frame := make([]byte, 24)
	pending := version
	for {
		if _, e = io.ReadFull(wal, frame); e != nil {
			break
		}
		if string(frame[8:16]) != string(wh[16:24]) {
			break
		}
		if _, e = io.ReadFull(wal, page); e != nil {
			break
		}
		if binary.BigEndian.Uint32(frame[:4]) == 1 {
			pending = int(binary.BigEndian.Uint32(page[60:64]))
		}
		if binary.BigEndian.Uint32(frame[4:8]) != 0 {
			version = pending
		}
	}
	return version, nil
}
func newerVersion() error {
	a := apperr.New(apperr.Invalid, "database created by newer version")
	a.Params = map[string]any{"reason": "newer_version"}
	return a
}
