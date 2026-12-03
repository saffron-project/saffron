package platform

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"time"
)

// Home-trash rename is only valid on the same filesystem; EXDEV is unsupported.
func trashFallback(p string) error {
	home, e := os.UserHomeDir()
	if e != nil {
		return apperr.File(e)
	}
	data := os.Getenv("XDG_DATA_HOME")
	if data == "" {
		data = filepath.Join(home, ".local", "share")
	}
	root := filepath.Join(data, "Trash")
	for _, d := range []string{"files", "info"} {
		if e = os.MkdirAll(filepath.Join(root, d), 0700); e != nil {
			return apperr.File(e)
		}
	}
	for i := 0; ; i++ {
		name := fmt.Sprintf("%s-%d-%d", filepath.Base(p), time.Now().UnixNano(), i)
		meta := filepath.Join(root, "info", name+".trashinfo")
		f, e := os.OpenFile(meta, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if os.IsExist(e) {
			continue
		}
		if e != nil {
			return apperr.File(e)
		}
		_, e = fmt.Fprintf(f, "[Trash Info]\nPath=%s\nDeletionDate=%s\n", (&url.URL{Path: p}).EscapedPath(), time.Now().Format("2006-01-02T15:04:05"))
		if e == nil {
			e = f.Sync()
		}
		ce := f.Close()
		if e == nil {
			e = ce
		}
		if e == nil {
			e = os.Rename(p, filepath.Join(root, "files", name))
		}
		if e != nil {
			os.Remove(meta)
			return apperr.Wrap(apperr.Unsupported, "cannot move item into home trash", e)
		}
		return nil
	}
}
