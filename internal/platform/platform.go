package platform

import (
	"errors"
	"github.com/zalando/go-keyring"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"saffron/internal/apperr"
)

type Clipboard struct {
	Text string `json:"text"`
	HTML string `json:"html,omitempty"`
}
type SecretValue struct {
	Value string `json:"value"`
	Found bool   `json:"found"`
}
type PickedFile struct {
	Name string `json:"name"`
	Data []byte `json:"data"`
}
type SkippedFile struct {
	Name   string `json:"name"`
	Reason string `json:"reason"`
}
type PickFilesOptions struct {
	Title    string   `json:"title"`
	Exts     []string `json:"exts,omitempty"`
	Multiple bool     `json:"multiple"`
}
type PickFilesResult struct {
	Files   []PickedFile  `json:"files"`
	Skipped []SkippedFile `json:"skipped,omitempty"`
}
type Platform interface {
	OS() string
	SecretGet(string, string) (string, bool, error)
	SecretSet(string, string, string) error
	SecretDelete(string, string) error
	Trash(string) error
	Reveal(string) error
	WriteClipboard(Clipboard) error
	OpenExternal(string) error
	PickFolder(string) (string, error)
	PickFiles(PickFilesOptions) (PickFilesResult, error)
}

// Dialogs are provided by the Wails composition root, keeping Wails off the core bindings.
type Dialogs struct {
	OpenExternal func(string) error
	Folder       func(string) (string, error)
	Files        func(PickFilesOptions) ([]string, error)
}
type Service struct{ dialogs Dialogs }
type Binding struct{ p Platform }

func New(dialogs Dialogs) *Service   { return &Service{dialogs} }
func NewBinding(p Platform) *Binding { return &Binding{p} }
func (s *Service) OS() string        { return runtime.GOOS }
func account(p, k string) (string, error) {
	if p == "" || k == "" {
		return "", apperr.New(apperr.Invalid, "empty secret identity")
	}
	return p + "/" + k, nil
}
func secretErr(e error) error {
	if e == nil {
		return nil
	}
	c := apperr.IO
	if runtime.GOOS == "linux" {
		c = apperr.Unsupported
	}
	return apperr.Wrap(c, "keyring operation failed", e)
}
func (s *Service) SecretGet(p, k string) (string, bool, error) {
	a, e := account(p, k)
	if e != nil {
		return "", false, e
	}
	v, e := keyring.Get("Saffron", a)
	if errors.Is(e, keyring.ErrNotFound) {
		return "", false, nil
	}
	return v, e == nil, secretErr(e)
}
func (s *Service) SecretSet(p, k, v string) error {
	a, e := account(p, k)
	if e != nil {
		return e
	}
	return secretErr(keyring.Set("Saffron", a, v))
}
func (s *Service) SecretDelete(p, k string) error {
	a, e := account(p, k)
	if e != nil {
		return e
	}
	e = keyring.Delete("Saffron", a)
	if errors.Is(e, keyring.ErrNotFound) {
		return nil
	}
	return secretErr(e)
}
func (s *Service) OpenExternal(raw string) error {
	u, e := url.Parse(raw)
	if e != nil || ((u.Scheme == "http" || u.Scheme == "https") && u.Host == "") || (u.Scheme != "http" && u.Scheme != "https" && u.Scheme != "mailto") {
		return apperr.New(apperr.Invalid, "only HTTP, HTTPS and mailto links are allowed")
	}
	if s.dialogs.OpenExternal != nil {
		return s.dialogs.OpenExternal(raw)
	}
	return openURL(raw)
}
func (s *Service) PickFolder(title string) (string, error) {
	if s.dialogs.Folder == nil {
		return "", apperr.New(apperr.Unsupported, "folder dialog unavailable")
	}
	return s.dialogs.Folder(title)
}
func (s *Service) PickFiles(o PickFilesOptions) (PickFilesResult, error) {
	r := PickFilesResult{Files: []PickedFile{}, Skipped: []SkippedFile{}}
	if s.dialogs.Files == nil {
		return r, apperr.New(apperr.Unsupported, "file dialog unavailable")
	}
	paths, e := s.dialogs.Files(o)
	if e != nil {
		return r, e
	}
	for _, p := range paths {
		f, e := os.Open(p)
		if e != nil {
			r.Skipped = append(r.Skipped, SkippedFile{filepath.Base(p), "unreadable"})
			continue
		}
		b, e := io.ReadAll(io.LimitReader(f, 20*1024*1024+1))
		f.Close()
		if e != nil {
			r.Skipped = append(r.Skipped, SkippedFile{filepath.Base(p), "unreadable"})
		} else if len(b) > 20*1024*1024 {
			r.Skipped = append(r.Skipped, SkippedFile{filepath.Base(p), "too_large"})
		} else {
			r.Files = append(r.Files, PickedFile{filepath.Base(p), b})
		}
	}
	return r, nil
}
func (b *Binding) OS() string { return b.p.OS() }
func (b *Binding) SecretGet(p, k string) (SecretValue, error) {
	v, ok, e := b.p.SecretGet(p, k)
	return SecretValue{v, ok}, e
}
func (b *Binding) SecretSet(p, k, v string) error                        { return b.p.SecretSet(p, k, v) }
func (b *Binding) SecretDelete(p, k string) error                        { return b.p.SecretDelete(p, k) }
func (b *Binding) WriteClipboard(c Clipboard) error                      { return b.p.WriteClipboard(c) }
func (b *Binding) OpenExternal(u string) error                           { return b.p.OpenExternal(u) }
func (b *Binding) PickFolder(t string) (string, error)                   { return b.p.PickFolder(t) }
func (b *Binding) PickFiles(o PickFilesOptions) (PickFilesResult, error) { return b.p.PickFiles(o) }
