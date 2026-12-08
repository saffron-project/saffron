package market

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"strings"
)

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// download fetches url into a staging zip file, verifying size and sha256 when
// expected values are given (empty sha256 or zero size skip the check). It
// returns the zip path; the caller removes it.
func (s *Service) download(rawURL, expectSHA string, expectSize, limit int64) (string, error) {
	if !secureURL(rawURL, s.testHTTP) {
		return "", withParams(apperr.Invalid, "address must be https", map[string]any{"reason": "https"})
	}
	ctx, cancel := fetchCtx()
	defer cancel()
	req, e := http.NewRequestWithContext(ctx, "GET", rawURL, nil)
	if e != nil {
		return "", withParams(apperr.Invalid, "invalid address", map[string]any{"reason": "https"})
	}
	resp, e := s.client.Do(req)
	if e != nil {
		return "", transportError(rawURL, e, os.IsTimeout(e) || ctx.Err() != nil)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		if resp.StatusCode == 404 {
			return "", apperr.New(apperr.NotFound, "package not found")
		}
		if resp.StatusCode == 403 || resp.StatusCode == 429 {
			return "", withParams(apperr.Network, "rate limited", map[string]any{"reason": "rate_limited"})
		}
		return "", apperr.New(apperr.Network, "download failed with status "+resp.Status)
	}
	out := filepath.Join(s.staging, randomName()+".zip")
	f, e := os.OpenFile(out, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return "", apperr.File(e)
	}
	h := sha256.New()
	var total int64
	buf := make([]byte, 64*1024)
	for {
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			total += int64(n)
			if total > limit {
				f.Close()
				os.Remove(out)
				return "", withParams(apperr.Invalid, "download too large", map[string]any{"limitMB": limit / (1024 * 1024)})
			}
			h.Write(buf[:n])
			if _, werr := f.Write(buf[:n]); werr != nil {
				f.Close()
				os.Remove(out)
				return "", apperr.File(werr)
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			f.Close()
			os.Remove(out)
			return "", transportError(rawURL, rerr, os.IsTimeout(rerr) || ctx.Err() != nil)
		}
	}
	if e = f.Close(); e != nil {
		os.Remove(out)
		return "", apperr.File(e)
	}
	sum := hex.EncodeToString(h.Sum(nil))
	if expectSHA != "" && sum != expectSHA {
		os.Remove(out)
		return "", withParams(apperr.Invalid, "checksum mismatch", map[string]any{"reason": "checksum"})
	}
	if expectSize != 0 && total != expectSize {
		os.Remove(out)
		return "", withParams(apperr.Invalid, "size mismatch", map[string]any{"reason": "checksum"})
	}
	return out, nil
}

// unzipPackage extracts zipPath into a fresh staging directory with zip-slip,
// symlink and size protection, and returns the directory. The caller removes it.
func (s *Service) unzipPackage(zipPath string) (string, error) {
	zr, e := zip.OpenReader(zipPath)
	if e != nil {
		return "", withParams(apperr.Invalid, "not a zip package", map[string]any{"reason": "layout"})
	}
	defer zr.Close()
	if len(zr.File) > 5000 {
		return "", withParams(apperr.Invalid, "too many files", map[string]any{"limitFiles": 5000})
	}
	dest := filepath.Join(s.staging, randomName())
	if e = os.MkdirAll(dest, 0700); e != nil {
		return "", apperr.File(e)
	}
	fail := func(err error) (string, error) {
		os.RemoveAll(dest)
		return "", err
	}
	var total int64
	hasManifest := false
	for _, zf := range zr.File {
		name := zf.Name
		if strings.Contains(name, "\\") || strings.HasPrefix(name, "/") || len(name) >= 2 && ((name[0] >= 'a' && name[0] <= 'z') || (name[0] >= 'A' && name[0] <= 'Z')) && name[1] == ':' {
			return fail(withParams(apperr.Invalid, "invalid package path", map[string]any{"reason": "layout"}))
		}
		clean := true
		segs := strings.Split(name, "/")
		for i, seg := range segs {
			if seg == "" && i == len(segs)-1 && zf.FileInfo().IsDir() {
				continue
			}
			if seg == ".." || seg == "" || seg == "." {
				clean = false
			}
		}
		if !clean {
			return fail(withParams(apperr.Invalid, "invalid package path", map[string]any{"reason": "layout"}))
		}
		if zf.Mode()&os.ModeSymlink != 0 {
			return fail(withParams(apperr.Invalid, "symbolic links not allowed", map[string]any{"reason": "layout"}))
		}
		target := filepath.Join(dest, filepath.FromSlash(name))
		rel, relErr := filepath.Rel(dest, target)
		if relErr != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return fail(withParams(apperr.Invalid, "package path escapes staging", map[string]any{"reason": "layout"}))
		}
		if zf.FileInfo().IsDir() {
			if e = os.MkdirAll(target, 0755); e != nil {
				return fail(apperr.File(e))
			}
			continue
		}
		if !zf.Mode().IsRegular() {
			return fail(withParams(apperr.Invalid, "special files not allowed", map[string]any{"reason": "layout"}))
		}
		if e = os.MkdirAll(filepath.Dir(target), 0755); e != nil {
			return fail(apperr.File(e))
		}
		rc, e := zf.Open()
		if e != nil {
			return fail(withParams(apperr.Invalid, "corrupt zip", map[string]any{"reason": "layout"}))
		}
		out, e := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		if e != nil {
			rc.Close()
			if os.IsExist(e) {
				return fail(withParams(apperr.Invalid, "duplicate package path", map[string]any{"reason": "layout"}))
			}
			return fail(apperr.File(e))
		}
		for {
			var n int64
			n, e = io.CopyN(out, rc, 1<<20)
			total += n
			if total > 200*1024*1024 {
				rc.Close()
				out.Close()
				return fail(withParams(apperr.Invalid, "package too large", map[string]any{"limitMB": 200}))
			}
			if e == io.EOF {
				e = nil
				break
			}
			if e != nil {
				break
			}
		}
		rc.Close()
		ce := out.Close()
		if e == nil {
			e = ce
		}
		if e != nil {
			return fail(apperr.File(e))
		}
		if name == "saffron-plugin.json" {
			hasManifest = true
		}
	}
	if !hasManifest {
		return fail(withParams(apperr.Invalid, "manifest not at package root", map[string]any{"reason": "layout"}))
	}
	return dest, nil
}

// manifestPreview reads only the fields needed for display; InstallStaged
// repeats the full validation before anything is installed.
type manifestPreview struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Version       string `json:"version"`
	APIVersion    int    `json:"apiVersion"`
	Author        string `json:"author"`
	MinAppVersion string `json:"minAppVersion"`
}
