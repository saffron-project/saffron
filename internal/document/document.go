package document

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"go.yaml.in/yaml/v3"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"saffron/internal/apperr"
	"saffron/internal/libpath"
	"strings"
	"sync"
)

type Doc struct {
	Path       string         `json:"path"`
	Meta       map[string]any `json:"meta"`
	MetaError  string         `json:"metaError,omitempty"`
	Body       string         `json:"body"`
	Hash       string         `json:"hash"`
	RootEpoch  int            `json:"rootEpoch"`
	WriteToken string         `json:"writeToken"`
}
type MetaOp struct {
	Op    string `json:"op"`
	Key   string `json:"key"`
	Value any    `json:"value,omitempty"`
}
type SaveRequest struct {
	Path       string         `json:"path"`
	BaseHash   string         `json:"baseHash"`
	Body       *string        `json:"body,omitempty"`
	Meta       []MetaOp       `json:"meta,omitempty"`
	FullMeta   map[string]any `json:"fullMeta,omitempty"`
	RootEpoch  int            `json:"rootEpoch"`
	WriteToken string         `json:"writeToken"`
	Resolve    string         `json:"resolve,omitempty"`
}
type SaveResult struct {
	Hash string         `json:"hash"`
	Meta map[string]any `json:"meta"`
}
type identity struct {
	token, seen, own string
	watch            bool
	parents          map[string]string
	file             os.FileInfo
}

// One library mutex also serializes writes to each path. Events must not reenter services.
type Service struct {
	mu    sync.Mutex
	root  string
	epoch int
	ids   map[string]*identity
	emit  func(string, any)
}
type Binding struct{ s *Service }

func New(emit func(string, any)) *Service {
	if emit == nil {
		emit = func(string, any) {}
	}
	return &Service{ids: map[string]*identity{}, emit: emit}
}
func NewBinding(s *Service) *Binding            { return &Binding{s} }
func (s *Service) BeginLibraryMutation() func() { s.mu.Lock(); return s.mu.Unlock }
func (s *Service) SetRoot(root string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.root = root
	s.epoch++
	s.ids = map[string]*identity{}
}
func hash(b []byte) string { v := sha256.Sum256(b); return hex.EncodeToString(v[:]) }
func statIdentity(path string) (os.FileInfo, error) {
	if runtime.GOOS != "windows" {
		return os.Stat(path)
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return f.Stat()
}

func token() string {
	var b [16]byte
	if _, e := rand.Read(b[:]); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b[:])
}

type parsed struct {
	bom, raw, body, nl string
	node               *yaml.Node
	err                string
	has                bool
}

func parse(b []byte) parsed {
	p := parsed{nl: "\n", node: &yaml.Node{Kind: yaml.MappingNode, Tag: "!!map"}}
	str := string(b)
	if strings.HasPrefix(str, "\xef\xbb\xbf") {
		p.bom = "\xef\xbb\xbf"
		str = str[3:]
	}
	if i := strings.IndexByte(str, '\n'); i > 0 && str[i-1] == '\r' {
		p.nl = "\r\n"
	}
	lines := strings.SplitAfter(str, "\n")
	if len(lines) > 0 && strings.TrimRight(lines[0], " \t\r\n") == "---" {
		pos := len(lines[0])
		for _, line := range lines[1:] {
			mark := strings.TrimRight(line, " \t\r\n")
			if mark == "---" || mark == "..." {
				p.has = true
				p.raw = str[:pos+len(line)]
				p.body = str[pos+len(line):]
				var n yaml.Node
				e := yaml.Unmarshal([]byte(str[len(lines[0]):pos]), &n)
				if e != nil {
					p.err = e.Error()
				} else if len(n.Content) > 0 {
					v := n.Content[0]
					if v.Tag != "!!null" {
						if v.Kind != yaml.MappingNode {
							p.err = "front matter must be a mapping"
						} else {
							p.node = v
						}
					}
				}
				var decoded map[string]any
				if p.err == "" {
					if e := p.node.Decode(&decoded); e != nil {
						p.err = e.Error()
					}
				}
				p.body = strings.ReplaceAll(p.body, "\r\n", "\n")
				return p
			}
			pos += len(line)
		}
	}
	p.body = strings.ReplaceAll(str, "\r\n", "\n")
	return p
}
func (p parsed) meta() map[string]any {
	m := map[string]any{}
	if p.err == "" {
		if e := p.node.Decode(&m); e != nil {
			return map[string]any{}
		}
	}
	if m == nil {
		m = map[string]any{}
	}
	for k, v := range m {
		m[k] = jsonValue(v)
	}
	return m
}

// YAML permits non-string nested map keys; the binding contract is JSON.
func jsonValue(v any) any {
	switch x := v.(type) {
	case map[any]any:
		m := map[string]any{}
		for k, v := range x {
			m[fmt.Sprint(k)] = jsonValue(v)
		}
		return m
	case map[string]any:
		for k, v := range x {
			x[k] = jsonValue(v)
		}
		return x
	case []any:
		for i, v := range x {
			x[i] = jsonValue(v)
		}
		return x
	}
	return v
}
func (p parsed) encode(changed bool) ([]byte, error) {
	front := p.raw
	if changed {
		if p.err != "" {
			return nil, apperr.New(apperr.Invalid, p.err)
		}
		front = ""
		if p.has || len(p.node.Content) > 0 {
			var buf bytes.Buffer
			enc := yaml.NewEncoder(&buf)
			enc.SetIndent(2)
			if e := enc.Encode(p.node); e != nil {
				return nil, apperr.Wrap(apperr.Invalid, "cannot encode metadata", e)
			}
			enc.Close()
			// Reparse the emitted YAML: aliases may still reference a removed anchor.
			var verified yaml.Node
			if err := yaml.Unmarshal(buf.Bytes(), &verified); err != nil {
				return nil, apperr.Wrap(apperr.Invalid, "metadata edit would invalidate YAML aliases", err)
			}
			var decoded map[string]any
			if err := verified.Decode(&decoded); err != nil {
				return nil, apperr.Wrap(apperr.Invalid, "metadata edit would invalidate YAML", err)
			}
			front = "---\n" + buf.String() + "---\n"
			if p.nl == "\r\n" {
				front = strings.ReplaceAll(front, "\n", "\r\n")
			}
		}
	}
	body := strings.ReplaceAll(p.body, "\r\n", "\n")
	if p.nl == "\r\n" {
		body = strings.ReplaceAll(body, "\n", "\r\n")
	}
	if front != "" && body != "" && !strings.HasSuffix(front, "\n") {
		front += p.nl
	}
	return []byte(p.bom + front + body), nil
}
func read(abs string) ([]byte, os.FileInfo, error) {
	f, e := os.Open(abs)
	if e != nil {
		c := apperr.IO
		if os.IsNotExist(e) {
			c = apperr.NotFound
		}
		return nil, nil, apperr.Wrap(c, "cannot open article", e)
	}
	defer f.Close()
	i, e := f.Stat()
	if e != nil {
		return nil, nil, apperr.File(e)
	}
	if !i.Mode().IsRegular() {
		return nil, nil, apperr.New(apperr.Invalid, "not a regular file")
	}
	b, e := io.ReadAll(io.LimitReader(f, 20*1024*1024+1))
	if e != nil {
		return nil, nil, apperr.File(e)
	}
	if len(b) > 20*1024*1024 {
		return nil, nil, apperr.Limit(20)
	}
	return b, i, nil
}
func (s *Service) read(path string, watch bool) (Doc, error) {
	abs, e := libpath.Resolve(s.root, path)
	if e != nil {
		return Doc{}, e
	}
	b, info, e := read(abs)
	if e != nil {
		return Doc{}, e
	}
	p := parse(b)
	id := s.ids[path]
	if id != nil && id.file != nil && !os.SameFile(id.file, info) {
		s.Removed(path)
		id = nil
	}
	if id == nil {
		id = &identity{token: token(), parents: map[string]string{}}
		s.ids[path] = id
	}
	id.file = info
	h := hash(b)
	if watch {
		id.watch = true
		id.seen = h
	}
	return Doc{path, p.meta(), p.err, p.body, h, s.epoch, id.token}, nil
}
func (s *Service) Read(path string) (Doc, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.read(path, false)
}
func (b *Binding) Read(path string) (Doc, error) { return b.s.Read(path) }
func (b *Binding) Open(path string) (Doc, error) {
	b.s.mu.Lock()
	defer b.s.mu.Unlock()
	return b.s.read(path, true)
}
func (b *Binding) Close(path string) error {
	b.s.mu.Lock()
	defer b.s.mu.Unlock()
	if _, e := libpath.Resolve(b.s.root, path); e != nil {
		return e
	}
	if i := b.s.ids[path]; i != nil {
		i.watch = false
	}
	return nil
}
func atomicWrite(abs string, data []byte, mode os.FileMode) error {
	if len(data) > 20*1024*1024 {
		return apperr.Limit(20)
	}
	tmp := filepath.Join(filepath.Dir(abs), "."+filepath.Base(abs)+".saffron-tmp")
	f, e := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if e != nil {
		return apperr.File(e)
	}
	defer os.Remove(tmp)
	if e = f.Chmod(mode); e == nil {
		_, e = f.Write(data)
	}
	if e == nil {
		e = f.Sync()
	}
	ce := f.Close()
	if e == nil {
		e = ce
	}
	if e == nil {
		e = os.Rename(tmp, abs)
	}
	if e != nil {
		return apperr.File(e)
	}
	if runtime.GOOS != "windows" {
		d, e := os.Open(filepath.Dir(abs))
		if e == nil {
			e = d.Sync()
			d.Close()
		}
		if e != nil {
			slog.Warn("directory sync failed after article commit", "error", e)
		}
	}
	return nil
}
func (s *Service) write(path, abs string, p parsed, changed bool, old []byte, mode os.FileMode) (SaveResult, error) {
	data, e := p.encode(changed)
	if e != nil {
		return SaveResult{}, e
	}
	if e = atomicWrite(abs, data, mode); e != nil {
		return SaveResult{}, e
	}
	id := s.ids[path]
	if id == nil {
		id = &identity{token: token(), parents: map[string]string{}}
		s.ids[path] = id
	}
	h := hash(data)
	id.own = h
	id.file, _ = statIdentity(abs)
	if hash(old) != h && parse(old).body == p.body {
		if len(id.parents) > 128 {
			id.parents = map[string]string{}
		}
		id.parents[h] = hash(old)
	}
	return SaveResult{h, p.meta()}, nil
}
func (b *Binding) Save(r SaveRequest) (SaveResult, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	abs, e := libpath.Resolve(s.root, r.Path)
	if e != nil {
		return SaveResult{}, e
	}
	conflict := func() (SaveResult, error) {
		return SaveResult{}, apperr.New(apperr.Conflict, "article version or identity changed")
	}
	id := s.ids[r.Path]
	if r.RootEpoch != s.epoch || id == nil || r.WriteToken != id.token {
		return conflict()
	}
	info, statErr := os.Stat(abs)
	if statErr != nil || id.file == nil || !os.SameFile(id.file, info) {
		return conflict()
	}
	if r.Resolve != "" && r.Resolve != "mine" {
		return SaveResult{}, apperr.New(apperr.Invalid, "unknown conflict resolution")
	}
	old, info, e := read(abs)
	if e != nil {
		if apperr.CodeOf(e) == apperr.NotFound {
			return conflict()
		}
		return SaveResult{}, e
	}
	mode := info.Mode().Perm()
	if r.Resolve == "" && hash(old) != r.BaseHash {
		cur := hash(old)
		for n := 0; n < 129 && cur != r.BaseHash; n++ {
			parent, ok := id.parents[cur]
			if !ok {
				return conflict()
			}
			cur = parent
		}
		if cur != r.BaseHash {
			return conflict()
		}
	}
	p := parse(old)
	changed := len(r.Meta) > 0 || r.Resolve == "mine"
	if changed && p.err != "" {
		return SaveResult{}, apperr.New(apperr.Invalid, p.err)
	}
	if r.Resolve == "mine" {
		if r.FullMeta == nil {
			return SaveResult{}, apperr.New(apperr.Invalid, "fullMeta required")
		}
		if e = p.node.Encode(r.FullMeta); e != nil {
			return SaveResult{}, apperr.Wrap(apperr.Invalid, "invalid metadata", e)
		}
	} else {
		for _, op := range r.Meta {
			if op.Key == "" || (op.Op != "set" && op.Op != "delete") {
				return SaveResult{}, apperr.New(apperr.Invalid, "invalid metadata operation")
			}
			idx := -1
			for i := 0; i < len(p.node.Content); i += 2 {
				if p.node.Content[i].Value == op.Key {
					idx = i
					break
				}
			}
			if op.Op == "delete" {
				if idx >= 0 {
					p.node.Content = append(p.node.Content[:idx], p.node.Content[idx+2:]...)
				}
				continue
			}
			var v yaml.Node
			if e = v.Encode(op.Value); e != nil {
				return SaveResult{}, apperr.Wrap(apperr.Invalid, "invalid metadata value", e)
			}
			if idx >= 0 {
				v.FootComment = p.node.Content[idx+1].FootComment
				v.HeadComment = p.node.Content[idx+1].HeadComment
				v.LineComment = p.node.Content[idx+1].LineComment
				v.Anchor = p.node.Content[idx+1].Anchor
				*p.node.Content[idx+1] = v
			} else {
				p.node.Content = append(p.node.Content, &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: op.Key}, &v)
			}
		}
	}
	if r.Body != nil {
		p.body = strings.ReplaceAll(*r.Body, "\r\n", "\n")
	}
	return s.write(r.Path, abs, p, changed, old, mode)
}
func (s *Service) UpdateFrontMatter(path string, edit func(*yaml.Node) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	abs, e := libpath.Resolve(s.root, path)
	if e != nil {
		return e
	}
	// Reconcile the physical identity before a metadata-only write can mark it
	// as our own. Watcher Remove/Rename events may still be queued.
	info, err := os.Stat(abs)
	if err != nil {
		return apperr.File(err)
	}
	if id := s.ids[path]; id != nil && (id.file == nil || !os.SameFile(id.file, info)) {
		s.Removed(path)
	}
	old, info, e := read(abs)
	if e != nil {
		return e
	}
	mode := info.Mode().Perm()
	p := parse(old)
	if p.err != "" {
		return apperr.New(apperr.Invalid, p.err)
	}
	if e = edit(p.node); e != nil {
		return e
	}
	r, e := s.write(path, abs, p, true, old, mode)
	if e == nil {
		s.emit("document:meta-changed", map[string]any{"path": path, "meta": r.Meta, "fromHash": hash(old), "hash": r.Hash})
	}
	return e
}
func (s *Service) ExtractTitle(head []byte) string {
	if len(head) > 65536 {
		head = head[:65536]
	}
	p := parse(head)
	if p.err != "" {
		return ""
	}
	for i := 0; i < len(p.node.Content); i += 2 {
		if p.node.Content[i].Value == "title" && p.node.Content[i+1].Tag == "!!str" {
			return p.node.Content[i+1].Value
		}
	}
	return ""
}
func (s *Service) OnDiskChange(path string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := s.ids[path]
	if id == nil || !id.watch {
		return
	}
	a, e := libpath.Resolve(s.root, path)
	if e != nil {
		return
	}
	b, _, e := read(a)
	if e != nil {
		return
	}
	h := hash(b)
	if h != id.seen && h != id.own {
		s.emit("document:external-change", map[string]any{"path": path, "hash": h})
		id.seen = h
	}
}
func prefix(p, from string) bool { return p == from || strings.HasPrefix(p, from+"/") }

// Moved and Removed are called while the caller holds BeginLibraryMutation.
func (s *Service) Moved(from, to string) {
	for p, id := range s.ids {
		if prefix(p, from) {
			delete(s.ids, p)
			q := to + strings.TrimPrefix(p, from)
			s.ids[q] = id
			if id.watch {
				s.emit("document:moved", map[string]any{"from": p, "to": q})
			}
		}
	}
}
func (s *Service) Removed(path string) {
	for p, id := range s.ids {
		if prefix(p, path) {
			delete(s.ids, p)
			if id.watch {
				s.emit("document:removed", map[string]any{"path": p})
			}
		}
	}
}

// OnIdentityChange consumes removal/rename provenance even if a replacement
// already exists by the time the coalesced watcher batch is processed.
func (s *Service) OnIdentityChange(path string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := s.ids[path]
	if id == nil {
		s.Removed(path) // Directory identity changes invalidate every tracked child.
		return
	}
	abs, e := libpath.Resolve(s.root, path)
	if e == nil && id.own != "" {
		info, err := os.Stat(abs)
		if err == nil && id.file != nil && os.SameFile(id.file, info) {
			data, _, err := read(abs)
			if err == nil && hash(data) == id.own {
				return
			}
		}
	}
	s.Removed(path)
}
