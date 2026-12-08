package plugin

import (
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"saffron/internal/apperr"
	"saffron/internal/store"
	"strings"
	"sync"
	"time"
)

type Origin struct {
	Kind string `json:"kind"`
	Ref  string `json:"ref,omitempty"`
}
type Info struct {
	ID        string          `json:"id"`
	Manifest  json.RawMessage `json:"manifest"`
	Source    string          `json:"source"`
	Version   string          `json:"version"`
	Origin    Origin          `json:"origin"`
	Enabled   bool            `json:"enabled"`
	Removable bool            `json:"removable"`
	Locked    bool            `json:"locked"`
	Error     string          `json:"error,omitempty"`
}
type Expect struct {
	ID      string
	Version string
	SHA256  string
}
type entry struct {
	info Info
	m    manifest
	dir  string
}
type Service struct {
	mu         sync.Mutex
	db         *store.DB
	builtin    fs.FS
	dir        string
	appVersion string
	entries    map[string]*entry
	emit       func(string, any)
}
type Binding struct{ s *Service }

func New(db *store.DB, builtin fs.FS, configDir, appVersion string, emit func(string, any)) (*Service, error) {
	if emit == nil {
		emit = func(string, any) {}
	}
	s := &Service{db: db, builtin: builtin, dir: filepath.Join(configDir, "plugins"), appVersion: appVersion, entries: map[string]*entry{}, emit: emit}
	if e := os.MkdirAll(s.dir, 0700); e != nil {
		return nil, apperr.File(e)
	}
	if e := s.scan(); e != nil {
		return nil, e
	}
	return s, nil
}
func NewBinding(s *Service) *Binding { return &Binding{s} }
func (s *Service) scan() error {
	ctx := context.Background()
	dirs, e := os.ReadDir(s.dir)
	if e != nil {
		return apperr.File(e)
	}
	for _, d := range dirs {
		p := filepath.Join(s.dir, d.Name())
		if strings.HasSuffix(d.Name(), ".installing") || strings.HasSuffix(d.Name(), ".failed") {
			if e = os.RemoveAll(p); e != nil {
				return apperr.File(e)
			}
		} else if strings.HasSuffix(d.Name(), ".backup") {
			dest := strings.TrimSuffix(p, ".backup")
			if _, e = os.Lstat(dest); os.IsNotExist(e) {
				e = os.Rename(p, dest)
			} else if e == nil {
				e = os.RemoveAll(p)
			}
			if e != nil {
				return apperr.File(e)
			}
		}
	}
	if s.builtin != nil {
		dirs, e := fs.ReadDir(s.builtin, ".")
		if e != nil {
			return apperr.File(e)
		}
		for _, d := range dirs {
			if !d.IsDir() || d.Name() == "_shared" {
				continue
			}
			raw, e := fs.ReadFile(s.builtin, path.Join(d.Name(), "saffron-plugin.json"))
			id := d.Name()
			m, ve := validate(raw)
			if ve == nil {
				id = m.ID
			}
			if e != nil {
				ve = e
			}
			if e = s.register(id, d.Name(), "builtin", raw, m, ve); e != nil {
				return e
			}
		}
	}
	dirs, e = os.ReadDir(s.dir)
	if e != nil {
		return apperr.File(e)
	}
	for _, d := range dirs {
		if !d.IsDir() {
			continue
		}
		raw, e := os.ReadFile(filepath.Join(s.dir, d.Name(), "saffron-plugin.json"))
		m, ve := validate(raw)
		if ve == nil && d.Name() != m.ID {
			ve = apperr.New(apperr.Invalid, "directory and plugin id differ")
		}
		if e != nil {
			ve = e
		}
		if e = s.register(d.Name(), d.Name(), "user", raw, m, ve); e != nil {
			return e
		}
	}
	rows, e := s.db.PluginList(ctx)
	if e != nil {
		return e
	}
	for _, r := range rows {
		if s.entries[r.ID] == nil {
			if e = s.db.PluginDelete(ctx, r.ID); e != nil {
				return e
			}
		}
	}
	return nil
}
func (s *Service) register(id, dir, source string, raw []byte, m manifest, ve error) error {
	if existing := s.entries[id]; existing != nil {
		return nil
	}
	r, ok, e := s.db.PluginGet(context.Background(), id)
	if e != nil {
		return e
	}
	if !ok {
		r = store.PluginRow{ID: id, Source: source, Enabled: source == "builtin", InstalledAt: time.Now()}
	}
	if source == "builtin" {
		r.Origin, r.OriginRef = "builtin", ""
	} else if r.Origin == "" {
		r.Origin = "folder"
	}
	r.Source = source
	if source == "builtin" {
		r.Version = s.appVersion
	} else {
		r.Version = m.Version
	}
	if ve == nil && source != "builtin" && m.MinAppVersion != "" && compareAppVersion(s.appVersion, m.MinAppVersion) < 0 {
		ve = apperr.New(apperr.Invalid, "requires Saffron "+m.MinAppVersion+" or newer")
	}
	i := Info{ID: id, Manifest: json.RawMessage("null"), Source: source, Version: r.Version, Origin: Origin{Kind: r.Origin, Ref: r.OriginRef}, Removable: source == "user"}
	if ve != nil {
		r.Enabled = false
		i.Error = ve.Error()
	} else {
		i.Manifest = append(json.RawMessage(nil), raw...)
	}
	i.Enabled = r.Enabled
	if e = s.db.PluginUpsert(context.Background(), r); e != nil {
		return e
	}
	s.entries[id] = &entry{i, m, dir}
	return nil
}
func (s *Service) locked(id string) bool {
	p := s.entries[id]
	if p == nil || !p.info.Enabled || p.m.Type != "editor" || p.info.Error != "" {
		return false
	}
	for other, v := range s.entries {
		if other != id && v.info.Enabled && v.info.Error == "" && v.m.Type == "editor" {
			return false
		}
	}
	return true
}
func (s *Service) list() ([]Info, error) {
	rows, e := s.db.PluginList(context.Background())
	out := []Info{}
	for _, r := range rows {
		if v := s.entries[r.ID]; v != nil {
			i := v.info
			i.Manifest = append(json.RawMessage(nil), i.Manifest...)
			i.Locked = s.locked(r.ID)
			out = append(out, i)
		}
	}
	return out, e
}
func (s *Service) List() ([]Info, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.list()
}
func (b *Binding) List() ([]Info, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.list()
}
func (s *Service) APIVersion() int { return 1 }

// SetOrigin rewrites the stored origin of an installed plugin. It exists only
// for index reclassification between "official" and "community".
func (s *Service) SetOrigin(id string, origin Origin) error {
	if origin.Kind != "official" && origin.Kind != "community" {
		return apperr.New(apperr.Invalid, "only official and community origins can be rewritten")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	v := s.entries[id]
	if v == nil {
		return apperr.New(apperr.NotFound, "plugin not installed")
	}
	if v.info.Source == "builtin" {
		return apperr.New(apperr.Locked, "builtin plugin origin cannot change")
	}
	r, ok, e := s.db.PluginGet(context.Background(), id)
	if e != nil {
		return e
	}
	if !ok {
		return apperr.New(apperr.NotFound, "plugin not installed")
	}
	if r.Origin != "official" && r.Origin != "community" {
		return apperr.New(apperr.Invalid, "only official and community origins can be rewritten")
	}
	r.Origin, r.OriginRef = origin.Kind, origin.Ref
	if e = s.db.PluginUpsert(context.Background(), r); e != nil {
		return e
	}
	v.info.Origin = origin
	s.emit("plugin:changed", map[string]any{"id": id})
	return nil
}
func (s *Service) enable(id string, on bool) error {
	v := s.entries[id]
	if v == nil {
		return apperr.New(apperr.NotFound, "plugin not installed")
	}
	if on && v.info.Error != "" {
		return apperr.New(apperr.Invalid, v.info.Error)
	}
	if !on && s.locked(id) {
		return apperr.New(apperr.Locked, "only enabled editor")
	}
	r, _, e := s.db.PluginGet(context.Background(), id)
	if e != nil {
		return e
	}
	r.Enabled = on
	if e = s.db.PluginUpsert(context.Background(), r); e != nil {
		return e
	}
	v.info.Enabled = on
	s.emit("plugin:changed", map[string]any{"id": id})
	return nil
}
func (b *Binding) SetEnabled(id string, on bool) error {
	b.s.mu.Lock()
	defer b.s.mu.Unlock()
	return b.s.enable(id, on)
}
func copyDir(src, dst string) error {
	return filepath.WalkDir(src, func(p string, d os.DirEntry, e error) error {
		if e != nil {
			return e
		}
		if d.Type()&os.ModeSymlink != 0 {
			return apperr.New(apperr.Invalid, "plugin contains symbolic link")
		}
		rel, e := filepath.Rel(src, p)
		if e != nil {
			return e
		}
		out := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(out, 0755)
		}
		i, e := d.Info()
		if e != nil {
			return e
		}
		if !i.Mode().IsRegular() {
			return apperr.New(apperr.Invalid, "plugin contains special file")
		}
		in, e := os.Open(p)
		if e != nil {
			return e
		}
		defer in.Close()
		f, e := os.OpenFile(out, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		if e != nil {
			return e
		}
		_, e = io.Copy(f, in)
		if e == nil {
			e = f.Sync()
		}
		ce := f.Close()
		if e == nil {
			e = ce
		}
		return e
	})
}
func (b *Binding) InstallFromDir(abs string) (Info, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.install(abs, Origin{Kind: "folder"}, Expect{})
}

// InstallStaged installs a directory prepared by the market module. The market
// module owns download, checksum and compatibility validation; this method
// repeats the manifest validation because the plugin module owns installation.
func (s *Service) InstallStaged(abs string, origin Origin, expect Expect) (Info, error) {
	if origin.Kind != "official" && origin.Kind != "community" && origin.Kind != "url" {
		return Info{}, apperr.New(apperr.Invalid, "invalid install origin")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.install(abs, origin, expect)
}

// rollbackInstall moves the just-installed directory aside before restoring
// the backup. Rename-first rollback avoids deleting the only restorable copy if
// removal or another file operation fails partway through.
func rollbackInstall(dest, backup string, had bool) error {
	failed := dest + ".failed"
	os.RemoveAll(failed)
	if _, e := os.Lstat(dest); e == nil {
		if e = os.Rename(dest, failed); e != nil {
			if rm := os.RemoveAll(dest); rm != nil {
				return rm
			}
		}
	}
	if had {
		if e := os.Rename(backup, dest); e != nil {
			return e
		}
	}
	return os.RemoveAll(failed)
}

func (s *Service) install(abs string, origin Origin, expect Expect) (Info, error) {
	var zero Info
	if !filepath.IsAbs(abs) {
		return zero, apperr.New(apperr.Invalid, "absolute plugin directory required")
	}
	raw, e := os.ReadFile(filepath.Join(abs, "saffron-plugin.json"))
	if e != nil {
		return zero, apperr.File(e)
	}
	m, e := validate(raw)
	if e != nil {
		return zero, apperr.Wrap(apperr.Invalid, "invalid manifest", e)
	}
	if m.MinAppVersion != "" && compareAppVersion(s.appVersion, m.MinAppVersion) < 0 {
		return zero, apperr.New(apperr.Invalid, "requires Saffron "+m.MinAppVersion+" or newer")
	}
	if expect.ID != "" && m.ID != expect.ID {
		return zero, apperr.New(apperr.Invalid, "staged plugin differs from the confirmed preview")
	}
	if expect.Version != "" && m.Version != expect.Version {
		return zero, apperr.New(apperr.Invalid, "staged version differs from the confirmed preview")
	}
	old := s.entries[m.ID]
	if old != nil && old.info.Source == "builtin" {
		return zero, apperr.New(apperr.AlreadyExists, "builtin plugin id")
	}
	tmp := filepath.Join(s.dir, m.ID+".installing")
	dest := filepath.Join(s.dir, m.ID)
	backup := dest + ".backup"
	if e = copyDir(abs, tmp); e != nil {
		os.RemoveAll(tmp)
		if apperr.CodeOf(e) == apperr.Invalid {
			return zero, e
		}
		return zero, apperr.File(e)
	}
	defer os.RemoveAll(tmp)
	if runtime.GOOS != "windows" {
		d, err := os.Open(tmp)
		if err != nil {
			return zero, apperr.File(err)
		}
		e = d.Sync()
		d.Close()
	}
	if e != nil {
		return zero, apperr.File(e)
	}
	had := false
	if _, e = os.Stat(dest); e == nil {
		if e = os.Rename(dest, backup); e != nil {
			return zero, apperr.File(e)
		}
		had = true
	}
	if e = os.Rename(tmp, dest); e != nil {
		if had {
			if rollback := os.Rename(backup, dest); rollback != nil {
				return zero, apperr.Wrap(apperr.IO, "install and rollback failed", rollback)
			}
		}
		return zero, apperr.File(e)
	}
	r, ok, e := s.db.PluginGet(context.Background(), m.ID)
	if e != nil {
		if rb := rollbackInstall(dest, backup, had); rb != nil {
			return zero, apperr.Wrap(apperr.IO, "database update and install rollback failed", rb)
		}
		return zero, e
	}
	if !ok {
		r = store.PluginRow{ID: m.ID, Source: "user", Enabled: true, InstalledAt: time.Now()}
	}
	r.Origin, r.OriginRef = origin.Kind, origin.Ref
	r.Version = m.Version
	if e = s.db.PluginUpsert(context.Background(), r); e != nil {
		if rb := rollbackInstall(dest, backup, had); rb != nil {
			return zero, apperr.Wrap(apperr.IO, "database update and install rollback failed", rb)
		}
		return zero, e
	}
	if had {
		// Backup cleanup is deliberately not part of the success condition: the
		// new files and database row are already committed, and startup scan will
		// remove a leftover backup when the installation directory exists.
		if e = os.RemoveAll(backup); e != nil {
			slog.Warn("plugin: could not remove install backup", "id", m.ID, "error", e)
		}
	}
	i := Info{ID: m.ID, Manifest: raw, Source: "user", Version: m.Version, Origin: origin, Enabled: r.Enabled, Removable: true}
	s.entries[m.ID] = &entry{i, m, m.ID}
	s.emit("plugin:changed", map[string]any{"id": m.ID})
	return i, nil
}
func (b *Binding) Uninstall(id string) error {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	v := s.entries[id]
	if v == nil {
		return apperr.New(apperr.NotFound, "plugin not installed")
	}
	if !v.info.Removable {
		return apperr.New(apperr.Locked, "builtin plugin cannot be removed")
	}
	if v.info.Enabled {
		if e := s.enable(id, false); e != nil {
			return e
		}
	}
	if e := os.RemoveAll(filepath.Join(s.dir, v.dir)); e != nil {
		return apperr.File(e)
	}
	if e := s.db.PluginDelete(context.Background(), id); e != nil {
		return e
	}
	delete(s.entries, id)
	s.emit("plugin:changed", map[string]any{"id": id})
	return nil
}
func (s *Service) storage(id, key string) error {
	if id == "" || s.entries[id] == nil || key == "" || len(key) > 256 {
		return apperr.New(apperr.Invalid, "invalid plugin storage identity")
	}
	return nil
}
func (b *Binding) StorageGet(id, key string) (json.RawMessage, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.storage(id, key); e != nil {
		return nil, e
	}
	v, ok, e := s.db.KV("plugin_storage").Get(context.Background(), id, key)
	if !ok {
		v = json.RawMessage("null")
	}
	return v, e
}
func (b *Binding) StorageAll(id string) (map[string]json.RawMessage, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.storage(id, "all"); e != nil {
		return nil, e
	}
	return s.db.KV("plugin_storage").All(context.Background(), id)
}
func (b *Binding) StorageSet(id, key string, v json.RawMessage) error {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.storage(id, key); e != nil {
		return e
	}
	if len(v) > 1024*1024 || !json.Valid(v) || strings.TrimSpace(string(v)) == "null" {
		return apperr.New(apperr.Invalid, "storage must be non-null JSON no larger than 1 MB")
	}
	return s.db.KV("plugin_storage").Set(context.Background(), id, key, v)
}
func (b *Binding) StorageDelete(id, key string) error {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.storage(id, key); e != nil {
		return e
	}
	return s.db.KV("plugin_storage").Delete(context.Background(), id, key)
}
func (s *Service) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		w.Header().Set("Cache-Control", "no-store")
		p := strings.TrimPrefix(r.URL.Path, "/plugins/")
		if !resourcePath(p) {
			http.NotFound(w, r)
			return
		}
		id, rel, ok := strings.Cut(p, "/")
		if !ok {
			http.NotFound(w, r)
			return
		}
		var f fs.File
		var e error
		if id == "_shared" {
			if s.builtin == nil {
				http.NotFound(w, r)
				return
			}
			f, e = s.builtin.Open(path.Join(id, rel))
		} else {
			v := s.entries[id]
			if v == nil {
				http.NotFound(w, r)
				return
			}
			if v.info.Source == "builtin" {
				f, e = s.builtin.Open(path.Join(v.dir, rel))
			} else {
				root := filepath.Join(s.dir, v.dir)
				root, err := filepath.EvalSymlinks(root)
				if err != nil {
					http.NotFound(w, r)
					return
				}
				abs := filepath.Join(root, filepath.FromSlash(rel))
				target, err := filepath.EvalSymlinks(abs)
				relative, err2 := filepath.Rel(root, target)
				if err != nil || err2 != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
					http.NotFound(w, r)
					return
				}
				f, e = os.Open(target)
			}
		}
		if e != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		i, e := f.Stat()
		if e != nil || !i.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		ext := strings.ToLower(path.Ext(rel))
		ct := mime.TypeByExtension(ext)
		if ext == ".js" || ext == ".mjs" {
			ct = "text/javascript"
		}
		if ct != "" {
			w.Header().Set("Content-Type", ct)
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if r.Method == "GET" {
			io.Copy(w, f)
		}
	})
}
