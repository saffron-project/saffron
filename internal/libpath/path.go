package libpath

import (
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"strings"
	"unicode"
)

func ValidName(name string) error {
	n := strings.TrimSpace(name)
	if n == "" || n == "." || n == ".." || strings.ContainsAny(n, "/\\:*?\"<>|") || strings.ContainsFunc(n, unicode.IsControl) {
		return apperr.New(apperr.Invalid, "invalid file name")
	}
	return nil
}
func Resolve(root, rel string) (string, error) {
	if root == "" {
		return "", apperr.New(apperr.OutsideLibrary, "no library open")
	}
	// Internal paths are literal names. Only reserved encoded separators and
	// encoded traversal segments are rejected; a bare percent is valid.
	lower := strings.ToLower(rel)
	encodedUnsafe := strings.Contains(lower, "%2f") || strings.Contains(lower, "%5c")
	for _, seg := range strings.Split(lower, "/") {
		dots := strings.ReplaceAll(seg, "%2e", ".")
		if dots == "." || dots == ".." {
			encodedUnsafe = true
		}
	}
	if encodedUnsafe || filepath.IsAbs(rel) || strings.ContainsAny(rel, "\\:\x00") {
		return "", apperr.New(apperr.Invalid, "invalid relative path")
	}
	if rel != "" {
		for _, s := range strings.Split(rel, "/") {
			if s == "." || s == ".." || s == "" {
				return "", apperr.New(apperr.Invalid, "invalid path segment")
			}
		}
	}
	abs := root
	for _, s := range strings.Split(rel, "/") {
		if s == "" {
			continue
		}
		abs = filepath.Join(abs, s)
		i, e := os.Lstat(abs)
		if e == nil && i.Mode()&os.ModeSymlink != 0 {
			return "", apperr.New(apperr.Invalid, "symbolic links are forbidden")
		}
		if e != nil && !os.IsNotExist(e) {
			return "", apperr.File(e)
		}
	}
	return abs, nil
}
