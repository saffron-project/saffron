package workspace

import (
	"fmt"
	"github.com/fsnotify/fsnotify"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"saffron/internal/apperr"
	"saffron/internal/document"
	"saffron/internal/libpath"
	"saffron/internal/platform"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type LibraryInfo struct {
	Path string `json:"path"`
	Name string `json:"name"`
}
type Node struct {
	Path     string  `json:"path"`
	Name     string  `json:"name"`
	Kind     string  `json:"kind"`
	Children []*Node `json:"children,omitempty"`
}
type IndexEntry struct {
	Path  string `json:"path"`
	Title string `json:"title"`
}
type Service struct {
	generation    atomic.Uint64
	scanMu        sync.Mutex
	scanPaused    atomic.Bool
	cachedVersion uint64
	cachedIndex   []IndexEntry
	titlesMu      sync.Mutex
	titles        map[string]string
	mu            sync.Mutex
	root          string
	doc           *document.Service
	p             platform.Platform
	emit          func(string, any)
	watch         *fsnotify.Watcher
	stop          chan struct{}
	done          chan struct{}
}
type Binding struct{ s *Service }

func New(doc *document.Service, p platform.Platform, emit func(string, any)) *Service {
	if emit == nil {
		emit = func(string, any) {}
	}
	return &Service{doc: doc, p: p, emit: emit, titles: map[string]string{}}
}
func NewBinding(s *Service) *Binding { return &Binding{s} }
func (s *Service) Close() error      { s.mu.Lock(); defer s.mu.Unlock(); s.stopWatch(); return nil }
func (s *Service) stopWatch() {
	if s.stop != nil {
		s.scanMu.Lock()
		close(s.stop)
		if s.watch != nil {
			s.watch.Close()
		}
		<-s.done
		s.scanMu.Unlock()
		s.stop = nil
		s.watch = nil
	}
}
func (b *Binding) Open(abs string) (LibraryInfo, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if !filepath.IsAbs(abs) {
		return LibraryInfo{}, apperr.New(apperr.Invalid, "library path must be absolute")
	}
	root, e := filepath.EvalSymlinks(abs)
	if e != nil {
		return LibraryInfo{}, apperr.Wrap(apperr.NotFound, "library unavailable", e)
	}
	d, e := os.ReadDir(root)
	if e != nil {
		return LibraryInfo{}, apperr.File(e)
	}
	_ = d
	s.stopWatch()
	s.cachedIndex = nil
	s.titlesMu.Lock()
	s.titles = map[string]string{}
	s.titlesMu.Unlock()
	s.generation.Add(1)
	s.root = root
	s.doc.SetRoot(root)
	s.stop = make(chan struct{})
	s.done = make(chan struct{})
	w, e := fsnotify.NewWatcher()
	s.watch = w
	if e != nil {
		slog.Warn("watcher unavailable; using polling", "error", e)
	}
	scan(root, w, true)
	initial := snapshot(root)
	go s.monitor(root, w, s.stop, s.done, initial)
	return LibraryInfo{root, filepath.Base(root)}, nil
}
func unwatchDir(w *fsnotify.Watcher, dir string) {
	if w == nil {
		return
	}
	prefix := dir + string(filepath.Separator)
	for _, p := range w.WatchList() {
		if strings.EqualFold(p, dir) || strings.HasPrefix(strings.ToLower(p), strings.ToLower(prefix)) {
			if err := w.Remove(p); err != nil {
				slog.Warn("cannot suspend directory watch", "path", p, "error", err)
			}
		}
	}
}

func (s *Service) scanWhenActive(root string, w *fsnotify.Watcher) {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	if !s.scanPaused.Load() {
		scan(root, w, false)
	}
}

func (s *Service) scanWorker(root string, w *fsnotify.Watcher, stop <-chan struct{}, requests <-chan struct{}) {
	for {
		select {
		case <-stop:
			return
		case <-requests:
			s.scanWhenActive(root, w)
		}
	}
}

func (s *Service) renameWatchedDir(from string, rename func() error) error {
	s.scanPaused.Store(true)
	defer s.scanPaused.Store(false)
	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	unwatchDir(s.watch, from)
	err := rename()
	scan(s.root, s.watch, false)
	return err
}

func scan(root string, w *fsnotify.Watcher, clean bool) {
	filepath.WalkDir(root, func(p string, d os.DirEntry, e error) error {
		if e != nil {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if d.IsDir() {
			if d.Name() == ".git" {
				return filepath.SkipDir
			}
			if w != nil {
				if e := w.Add(p); e != nil {
					slog.Warn("watch registration failed; polling remains active", "error", e)
				}
			}
		} else if clean && strings.HasPrefix(d.Name(), ".") && strings.HasSuffix(d.Name(), ".saffron-tmp") {
			if e := os.Remove(p); e != nil {
				slog.Warn("cannot remove stale temporary file", "error", e)
			}
		}
		return nil
	})
}
func snapshot(root string) map[string]string {
	m := map[string]string{}
	filepath.WalkDir(root, func(p string, d os.DirEntry, e error) error {
		if e != nil {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if d.IsDir() && d.Name() == ".git" {
			return filepath.SkipDir
		}
		if strings.HasSuffix(d.Name(), ".saffron-tmp") {
			return nil
		}
		i, e := d.Info()
		if e == nil {
			r, _ := filepath.Rel(root, p)
			if r != "." {
				m[filepath.ToSlash(r)] = fmt.Sprintf("%d:%d:%t", i.ModTime().UnixNano(), i.Size(), d.IsDir())
			}
		}
		return nil
	})
	return m
}
func (s *Service) monitor(root string, w *fsnotify.Watcher, stop, done chan struct{}, old map[string]string) {
	defer close(done)
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	poll := time.NewTicker(5 * time.Second)
	defer poll.Stop()
	var ev <-chan fsnotify.Event
	var errs <-chan error
	if w != nil {
		ev = w.Events
		errs = w.Errors
	}
	pending := false
	touched := map[string]fsnotify.Op{}
	treeAt := time.Time{}
	scanRequests := make(chan struct{}, 1)
	go s.scanWorker(root, w, stop, scanRequests)
	for {
		select {
		case <-stop:
			return
		case event, ok := <-ev:
			if !ok {
				ev = nil
			} else {
				pending = true
				if rel, err := filepath.Rel(root, event.Name); err == nil {
					touched[filepath.ToSlash(rel)] |= event.Op
				}
			}
		case e, ok := <-errs:
			if !ok {
				errs = nil
			} else {
				slog.Warn("watcher error; polling remains active", "error", e)
			}
		case <-poll.C:
			pending = true
		case <-tick.C:
			if pending {
				if s.scanPaused.Load() {
					continue
				}
				next := snapshot(root)
				pending = false
				changed := false
				for rel, op := range touched {
					if op&(fsnotify.Remove|fsnotify.Rename) != 0 {
						s.doc.OnIdentityChange(rel)
					}
					s.titlesMu.Lock()
					delete(s.titles, rel)
					s.titlesMu.Unlock()
					if strings.EqualFold(filepath.Ext(rel), ".md") {
						s.doc.OnDiskChange(rel)
						changed = true
					}
				}
				touched = map[string]fsnotify.Op{}
				unlock := s.doc.BeginLibraryMutation()
				for p := range old {
					if _, ok := next[p]; !ok {
						s.doc.Removed(p)
						changed = true
					}
				}
				unlock()
				for p, v := range next {
					if before, ok := old[p]; !ok || before != v {
						s.titlesMu.Lock()
						delete(s.titles, p)
						s.titlesMu.Unlock()
						changed = true
						if strings.EqualFold(filepath.Ext(p), ".md") {
							s.doc.OnDiskChange(p)
						}
					}
				}
				if changed {
					s.generation.Add(1)
					select {
					case scanRequests <- struct{}{}:
					default:
					}
					s.emit("workspace:index-changed", map[string]any{})
					treeAt = time.Now().Add(200 * time.Millisecond)
				}
				old = next
			}
			if !treeAt.IsZero() && time.Now().After(treeAt) {
				treeAt = time.Time{}
				s.emit("workspace:tree-changed", map[string]any{})
			}
		}
	}
}
func (b *Binding) Current() (*LibraryInfo, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.root == "" {
		return nil, nil
	}
	return &LibraryInfo{s.root, filepath.Base(s.root)}, nil
}
func natural(a, b string) bool {
	a = strings.ToLower(a)
	b = strings.ToLower(b)
	for len(a) > 0 && len(b) > 0 {
		if a[0] >= '0' && a[0] <= '9' && b[0] >= '0' && b[0] <= '9' {
			i, j := 0, 0
			for i < len(a) && a[i] >= '0' && a[i] <= '9' {
				i++
			}
			for j < len(b) && b[j] >= '0' && b[j] <= '9' {
				j++
			}
			x := strings.TrimLeft(a[:i], "0")
			y := strings.TrimLeft(b[:j], "0")
			if len(x) != len(y) {
				return len(x) < len(y)
			}
			if x != y {
				return x < y
			}
			a = a[i:]
			b = b[j:]
		} else {
			if a[0] != b[0] {
				return a[0] < b[0]
			}
			a = a[1:]
			b = b[1:]
		}
	}
	return a < b
}
func tree(root, rel string) (*Node, error) {
	abs := filepath.Join(root, filepath.FromSlash(rel))
	entries, e := os.ReadDir(abs)
	if e != nil {
		return nil, apperr.File(e)
	}
	n := &Node{Path: rel, Name: filepath.Base(abs), Kind: "dir", Children: []*Node{}}
	for _, d := range entries {
		if d.Type()&os.ModeSymlink != 0 || d.Name() == ".git" || strings.HasSuffix(d.Name(), ".saffron-tmp") {
			continue
		}
		p := path.Join(rel, d.Name())
		if d.IsDir() {
			v, e := tree(root, p)
			if e != nil {
				return nil, e
			}
			n.Children = append(n.Children, v)
		} else if strings.EqualFold(filepath.Ext(d.Name()), ".md") {
			n.Children = append(n.Children, &Node{Path: p, Name: strings.TrimSuffix(d.Name(), filepath.Ext(d.Name())), Kind: "article"})
		}
	}
	sort.SliceStable(n.Children, func(i, j int) bool {
		a, b := n.Children[i], n.Children[j]
		if a.Kind != b.Kind {
			return a.Kind == "dir"
		}
		if strings.EqualFold(a.Name, b.Name) {
			return a.Name < b.Name
		}
		return natural(a.Name, b.Name)
	})
	return n, nil
}
func (b *Binding) Tree() (*Node, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, e := libpath.Resolve(s.root, ""); e != nil {
		return nil, e
	}
	return tree(s.root, "")
}
func (b *Binding) Index() ([]IndexEntry, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, e := libpath.Resolve(s.root, ""); e != nil {
		return nil, e
	}
	version := s.generation.Load()
	if s.cachedIndex != nil && s.cachedVersion == version {
		return append([]IndexEntry{}, s.cachedIndex...), nil
	}
	t, e := tree(s.root, "")
	if e != nil {
		return nil, e
	}
	out := []IndexEntry{}
	var walk func(*Node)
	walk = func(n *Node) {
		if n.Kind == "article" {
			s.titlesMu.Lock()
			title, cached := s.titles[n.Path]
			s.titlesMu.Unlock()
			if !cached {
				title = n.Name
				f, e := os.Open(filepath.Join(s.root, filepath.FromSlash(n.Path)))
				if e == nil {
					head, _ := io.ReadAll(io.LimitReader(f, 65536))
					f.Close()
					if v := s.doc.ExtractTitle(head); v != "" {
						title = v
					}
				}
				s.titlesMu.Lock()
				s.titles[n.Path] = title
				s.titlesMu.Unlock()
			}
			out = append(out, IndexEntry{n.Path, title})
		}
		for _, c := range n.Children {
			walk(c)
		}
	}
	walk(t)
	s.cachedIndex = append([]IndexEntry{}, out...)
	s.cachedVersion = version
	return out, nil
}
func (s *Service) changed() {
	s.generation.Add(1)
	s.titlesMu.Lock()
	s.titles = map[string]string{}
	s.titlesMu.Unlock()
	s.emit("workspace:tree-changed", map[string]any{})
	s.emit("workspace:index-changed", map[string]any{})
}
func (b *Binding) CreateArticle(dir string) (string, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	unlock := s.doc.BeginLibraryMutation()
	defer unlock()
	abs, e := libpath.Resolve(s.root, dir)
	if e != nil {
		return "", e
	}
	for i := 1; ; i++ {
		name := "未命名"
		if i > 1 {
			name += " " + strconv.Itoa(i)
		}
		name += ".md"
		f, e := os.OpenFile(filepath.Join(abs, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		if os.IsExist(e) {
			continue
		}
		if e != nil {
			return "", apperr.File(e)
		}
		e = f.Close()
		if e != nil {
			return "", apperr.File(e)
		}
		s.changed()
		return path.Join(dir, name), nil
	}
}
func (b *Binding) CreateDir(parent, name string) (string, error) {
	name = strings.TrimSpace(name)
	auto := name == ""
	if !auto {
		if e := libpath.ValidName(name); e != nil {
			return "", e
		}
	}
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.doc.BeginLibraryMutation()
	defer u()
	if _, e := libpath.Resolve(s.root, parent); e != nil {
		return "", e
	}
	for i := 1; ; i++ {
		leaf := name
		if auto {
			leaf = "未命名"
			if i > 1 {
				leaf += " " + strconv.Itoa(i)
			}
		}
		rel := path.Join(parent, leaf)
		abs, e := libpath.Resolve(s.root, rel)
		if e != nil {
			return "", e
		}
		if e = os.Mkdir(abs, 0755); e != nil {
			if os.IsExist(e) {
				if auto {
					continue
				}
				return "", apperr.New(apperr.AlreadyExists, "directory exists")
			}
			return "", apperr.File(e)
		}
		s.changed()
		return rel, nil
	}
}
func (b *Binding) Rename(rel, newName string, uniquify bool) (string, error) {
	if rel == "" {
		return "", apperr.New(apperr.Invalid, "cannot rename library root")
	}
	if e := libpath.ValidName(newName); e != nil {
		return "", e
	}
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	abs, e := libpath.Resolve(s.root, rel)
	if e != nil {
		return "", e
	}
	info, e := os.Stat(abs)
	if e != nil {
		return "", apperr.File(e)
	}
	newName = strings.TrimSpace(newName)
	if !info.IsDir() && strings.EqualFold(filepath.Ext(rel), ".md") && !strings.EqualFold(filepath.Ext(newName), ".md") {
		newName += ".md"
	}
	base, ext := newName, ""
	if !info.IsDir() {
		ext = filepath.Ext(newName)
		base = strings.TrimSuffix(newName, ext)
	}
	for i := 1; ; i++ {
		n := base
		if i > 1 {
			n += " " + strconv.Itoa(i)
		}
		to := path.Join(path.Dir(rel), n+ext)
		if to == rel {
			return rel, nil
		}
		dest, e := libpath.Resolve(s.root, to)
		if e != nil {
			return "", e
		}
		if _, e = os.Lstat(dest); e == nil {
			if uniquify {
				continue
			}
			return "", apperr.New(apperr.AlreadyExists, "target exists")
		} else if !os.IsNotExist(e) {
			return "", apperr.File(e)
		}
		rename := func() error {
			u := s.doc.BeginLibraryMutation()
			defer u()
			if err := os.Rename(abs, dest); err != nil {
				return err
			}
			s.doc.Moved(rel, to)
			return nil
		}
		if runtime.GOOS == "windows" && info.IsDir() {
			e = s.renameWatchedDir(abs, rename)
		} else {
			e = rename()
		}
		if e != nil {
			return "", apperr.File(e)
		}
		s.changed()
		return to, nil
	}
}
func (b *Binding) Trash(rel string) error {
	if rel == "" {
		return apperr.New(apperr.Invalid, "cannot trash library root")
	}
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.doc.BeginLibraryMutation()
	defer u()
	abs, e := libpath.Resolve(s.root, rel)
	if e != nil {
		return e
	}
	if s.p == nil {
		return apperr.New(apperr.Unsupported, "platform unavailable")
	}
	if e = s.p.Trash(abs); e != nil {
		return e
	}
	s.doc.Removed(rel)
	s.changed()
	return nil
}
func (b *Binding) Reveal(rel string) error {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	abs, e := libpath.Resolve(s.root, rel)
	if e != nil {
		return e
	}
	if s.p == nil {
		return apperr.New(apperr.Unsupported, "platform unavailable")
	}
	return s.p.Reveal(abs)
}
func (b *Binding) ReadFile(rel string) ([]byte, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	abs, e := libpath.Resolve(s.root, rel)
	if e != nil {
		return nil, e
	}
	f, e := os.Open(abs)
	if e != nil {
		return nil, apperr.File(e)
	}
	defer f.Close()
	v, e := io.ReadAll(io.LimitReader(f, 50*1024*1024+1))
	if e != nil {
		return nil, apperr.File(e)
	}
	if len(v) > 50*1024*1024 {
		return nil, apperr.Limit(50)
	}
	return v, nil
}
func (b *Binding) WriteAsset(article, file string, data []byte) (string, error) {
	if e := libpath.ValidName(file); e != nil {
		return "", e
	}
	if len(data) > 20*1024*1024 {
		return "", apperr.Limit(20)
	}
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	u := s.doc.BeginLibraryMutation()
	defer u()
	a, e := libpath.Resolve(s.root, article)
	if e != nil {
		return "", e
	}
	if i, e := os.Stat(a); e != nil || !i.Mode().IsRegular() {
		return "", apperr.New(apperr.NotFound, "article unavailable")
	}
	dir := path.Join(path.Dir(article), "assets")
	abs, e := libpath.Resolve(s.root, dir)
	if e != nil {
		return "", e
	}
	if e = os.MkdirAll(abs, 0755); e != nil {
		return "", apperr.File(e)
	}
	ext := filepath.Ext(file)
	base := strings.TrimSuffix(file, ext)
	for i := 1; ; i++ {
		n := base
		if i > 1 {
			n += "-" + strconv.Itoa(i)
		}
		n += ext
		target, e := libpath.Resolve(s.root, path.Join(dir, n))
		if e != nil {
			return "", e
		}
		f, e := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
		if os.IsExist(e) {
			continue
		}
		if e != nil {
			return "", apperr.File(e)
		}
		_, e = f.Write(data)
		if e == nil {
			e = f.Sync()
		}
		ce := f.Close()
		if e == nil {
			e = ce
		}
		if e != nil {
			os.Remove(target)
			return "", apperr.File(e)
		}
		return "assets/" + n, nil
	}
}
func (s *Service) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		p := strings.TrimPrefix(r.URL.Path, "/library/")
		ext := strings.ToLower(filepath.Ext(p))
		if !strings.Contains("|.png|.jpg|.jpeg|.gif|.webp|.svg|.avif|", "|"+ext+"|") {
			http.NotFound(w, r)
			return
		}
		abs, e := libpath.Resolve(s.root, p)
		if e != nil {
			http.NotFound(w, r)
			return
		}
		http.ServeFile(w, r, abs)
	})
}
