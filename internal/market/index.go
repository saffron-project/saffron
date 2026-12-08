package market

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"strings"
	"time"
)

type indexVersion struct {
	Version       string `json:"version"`
	APIVersion    int    `json:"apiVersion"`
	MinAppVersion string `json:"minAppVersion"`
	URL           string `json:"url"`
	SHA256        string `json:"sha256"`
	Size          int64  `json:"size"`
	PublishedAt   string `json:"publishedAt"`
	Readme        *struct {
		URL    string `json:"url"`
		SHA256 string `json:"sha256"`
		Size   int64  `json:"size"`
	} `json:"readme"`
}
type indexPlugin struct {
	ID          string         `json:"id"`
	Name        string         `json:"name"`
	Author      string         `json:"author"`
	Description string         `json:"description"`
	Type        string         `json:"type"`
	Repository  string         `json:"repository"`
	Official    bool           `json:"official"`
	Versions    []indexVersion `json:"versions"`
}
type indexDoc struct {
	Schema      int           `json:"schema"`
	GeneratedAt string        `json:"generatedAt"`
	Plugins     []indexPlugin `json:"plugins"`
}

// parseIndex validates the document and drops invalid entries one at a time.
func parseIndex(raw []byte) (*indexDoc, error) {
	if len(raw) > 10*1024*1024 {
		return nil, apperr.New(apperr.Invalid, "index larger than 10 MB")
	}
	var doc indexDoc
	if e := json.Unmarshal(raw, &doc); e != nil {
		return nil, apperr.Wrap(apperr.Invalid, "index is not valid JSON", e)
	}
	if doc.Schema != 1 {
		return nil, apperr.New(apperr.Invalid, "index schema not supported")
	}
	kept := doc.Plugins[:0]
	for _, p := range doc.Plugins {
		if !validIndexPlugin(p) {
			slog.Warn("market: dropping invalid index entry", "id", p.ID)
			continue
		}
		vs := p.Versions[:0]
		for _, v := range p.Versions {
			if validIndexVersion(v) {
				vs = append(vs, v)
			}
		}
		p.Versions = vs
		kept = append(kept, p)
	}
	doc.Plugins = kept
	return &doc, nil
}
func validIndexPlugin(p indexPlugin) bool {
	if !pluginIDRule.MatchString(p.ID) || p.Name == "" {
		return false
	}
	switch p.Type {
	case "editor", "publish", "feature", "theme":
	default:
		return false
	}
	if len(p.Description) > 600 { // 200 characters at up to 3 bytes each
		return false
	}
	return true
}
func validIndexVersion(v indexVersion) bool {
	if !semverRule.MatchString(v.Version) || !allowedURL(v.URL) || !sha256Rule.MatchString(v.SHA256) || v.Size <= 0 || v.Size > 50*1024*1024 {
		return false
	}
	if v.Readme != nil && (!allowedURL(v.Readme.URL) || !sha256Rule.MatchString(v.Readme.SHA256) || v.Readme.Size <= 0 || v.Readme.Size > 512*1024) {
		return false
	}
	return true
}

// fetchIndex downloads the index, honouring the cached ETag. It returns the
// raw document and whether the network fetch succeeded.
func (s *Service) fetchIndex() (raw []byte, fetched bool, err error) {
	if s.indexURL == "" {
		return nil, false, errNotConfigured
	}
	if !allowedURL(s.indexURL) {
		return nil, false, apperr.New(apperr.Invalid, "index address must be https")
	}
	ctx, cancel := fetchCtx()
	defer cancel()
	req, e := http.NewRequestWithContext(ctx, "GET", s.indexURL, nil)
	if e != nil {
		return nil, false, apperr.New(apperr.Invalid, "invalid index address")
	}
	if s.etag != "" {
		req.Header.Set("If-None-Match", s.etag)
	}
	resp, e := s.client.Do(req)
	if e != nil {
		return nil, false, apperr.Wrap(apperr.Network, "index fetch failed", e)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified && len(s.cachedRaw()) > 0 {
		return s.cachedRaw(), true, nil
	}
	if resp.StatusCode != 200 {
		return nil, false, apperr.New(apperr.Network, "index fetch failed with status "+resp.Status)
	}
	raw, e = io.ReadAll(io.LimitReader(resp.Body, 10*1024*1024+1))
	if e != nil {
		return nil, false, apperr.Wrap(apperr.Network, "index read failed", e)
	}
	if len(raw) > 10*1024*1024 {
		return nil, false, apperr.New(apperr.Invalid, "index larger than 10 MB")
	}
	if _, e = parseIndex(raw); e != nil {
		return nil, false, e
	}
	if et := resp.Header.Get("ETag"); et != "" {
		s.etag = et
	}
	tmp := filepath.Join(s.dir, "index.json.tmp")
	if e = os.WriteFile(tmp, raw, 0600); e != nil {
		return nil, false, apperr.File(e)
	}
	if e = os.Rename(tmp, filepath.Join(s.dir, "index.json")); e != nil {
		return nil, false, apperr.File(e)
	}
	return raw, true, nil
}

func (s *Service) cachedRaw() []byte {
	b, _ := os.ReadFile(filepath.Join(s.dir, "index.json"))
	return b
}

// loadIndexLocked returns the in-memory index, loading the disk cache if needed.
func (s *Service) loadIndexLocked() (*indexDoc, error) {
	if s.index != nil {
		return s.index, nil
	}
	raw := s.cachedRaw()
	if len(raw) == 0 {
		return nil, apperr.New(apperr.Network, "no cached index")
	}
	doc, e := parseIndex(raw)
	if e != nil {
		return nil, e
	}
	s.index = doc
	if s.fetchedAt.IsZero() {
		if st, err := os.Stat(filepath.Join(s.dir, "index.json")); err == nil {
			s.fetchedAt = st.ModTime()
		}
	}
	return doc, nil
}

func (s *Service) catalogLocked(refresh bool) (Catalog, error) {
	stale := false
	fetched := false
	if refresh || s.index == nil && len(s.cachedRaw()) == 0 {
		raw, ok, e := s.fetchIndex()
		if e != nil {
			if _, cerr := s.loadIndexLocked(); cerr != nil {
				return Catalog{}, e
			}
			stale = true
		} else if ok {
			doc, e := parseIndex(raw)
			if e != nil {
				if _, cerr := s.loadIndexLocked(); cerr != nil {
					return Catalog{}, e
				}
				stale = true
			} else {
				s.index = doc
				s.fetchedAt = s.now()
				fetched = true
			}
		}
	}
	doc, e := s.loadIndexLocked()
	if e != nil {
		return Catalog{}, e
	}
	if !fetched && !refresh {
		stale = true
	}
	if refresh && !fetched && !stale {
		stale = false
	}
	installed, e := s.installedLocked()
	if e != nil {
		return Catalog{}, e
	}
	out := Catalog{Entries: []Entry{}, Stale: stale}
	if !s.fetchedAt.IsZero() {
		out.FetchedAt = s.fetchedAt.UTC().Format(time.RFC3339)
	}
	for _, p := range doc.Plugins {
		entry := s.entryFor(p, installed)
		if entry == nil {
			continue
		}
		out.Entries = append(out.Entries, *entry)
	}
	return out, nil
}

func (s *Service) installedLocked() (map[string]plugin.Info, error) {
	list, e := s.plugins.List()
	if e != nil {
		return nil, e
	}
	out := map[string]plugin.Info{}
	for _, i := range list {
		out[i.ID] = i
	}
	return out, nil
}

// entryFor builds the public entry for one index plugin, or nil when it must
// be hidden (same id as a builtin plugin).
func (s *Service) entryFor(p indexPlugin, installed map[string]plugin.Info) *Entry {
	if info, ok := installed[p.ID]; ok && info.Source == "builtin" {
		return nil
	}
	entry := &Entry{ID: p.ID, Name: p.Name, Author: p.Author, Description: p.Description, Type: p.Type, Repository: p.Repository, Official: p.Official}
	var best *indexVersion
	for i := range p.Versions {
		v := &p.Versions[i]
		if !s.compatible(v.APIVersion, v.MinAppVersion, v.Version) {
			continue
		}
		if best == nil || plugin.CompareVersions(v.Version, best.Version) > 0 {
			best = v
		}
	}
	if best != nil {
		entry.Latest = &Package{Version: best.Version, APIVersion: best.APIVersion, MinAppVersion: best.MinAppVersion, PublishedAt: best.PublishedAt, Size: best.Size}
	}
	info, ok := installed[p.ID]
	switch {
	case !ok && best != nil:
		entry.State = "none"
	case !ok:
		entry.State = "incompatible"
	default:
		entry.Installed = info.Version
		if best != nil && plugin.CompareVersions(best.Version, info.Version) > 0 {
			entry.State = "update"
		} else {
			entry.State = "installed"
		}
	}
	return entry
}

func (b *Binding) Catalog(refresh bool) (Catalog, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.catalogLocked(refresh)
}

func (s *Service) findVersion(id, version string) (*indexPlugin, *indexVersion) {
	doc, e := s.loadIndexLocked()
	if e != nil {
		return nil, nil
	}
	for i := range doc.Plugins {
		if doc.Plugins[i].ID != id {
			continue
		}
		if version == "" {
			return &doc.Plugins[i], nil
		}
		for j := range doc.Plugins[i].Versions {
			if doc.Plugins[i].Versions[j].Version == version {
				return &doc.Plugins[i], &doc.Plugins[i].Versions[j]
			}
		}
		return &doc.Plugins[i], nil
	}
	return nil, nil
}

// latestCompatible returns the newest compatible version of one index plugin.
func (s *Service) latestCompatible(p *indexPlugin) *indexVersion {
	var best *indexVersion
	for i := range p.Versions {
		v := &p.Versions[i]
		if !s.compatible(v.APIVersion, v.MinAppVersion, v.Version) {
			continue
		}
		if best == nil || plugin.CompareVersions(v.Version, best.Version) > 0 {
			best = v
		}
	}
	return best
}

func (b *Binding) Readme(id string) (string, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	p, _ := s.findVersion(id, "")
	if p == nil {
		return "", apperr.New(apperr.NotFound, "plugin not in index")
	}
	v := s.latestCompatible(p)
	if v == nil || v.Readme == nil {
		return "", nil
	}
	cache := filepath.Join(s.dir, "readme", id+"@"+v.Version+".md")
	if raw, e := os.ReadFile(cache); e == nil {
		sum := sha256Hex(raw)
		if sum == v.Readme.SHA256 {
			return string(raw), nil
		}
	}
	raw, e := s.download(v.Readme.URL, v.Readme.SHA256, v.Readme.Size, 512*1024)
	if e != nil {
		return "", e
	}
	defer os.Remove(raw)
	content, e := os.ReadFile(raw)
	if e != nil {
		return "", apperr.File(e)
	}
	if !validUTF8(content) {
		return "", withParams(apperr.Invalid, "readme is not valid UTF-8", map[string]any{"reason": "readme"})
	}
	if e = os.WriteFile(cache, content, 0600); e != nil {
		return "", apperr.File(e)
	}
	return string(content), nil
}

func validUTF8(b []byte) bool {
	for i := 0; i < len(b); {
		if b[i] < 0x80 {
			i++
			continue
		}
		n := 0
		switch {
		case b[i]&0xE0 == 0xC0:
			n = 1
			if b[i] < 0xC2 {
				return false
			}
		case b[i]&0xF0 == 0xE0:
			n = 2
		case b[i]&0xF8 == 0xF0:
			n = 3
			if b[i] > 0xF4 {
				return false
			}
		default:
			return false
		}
		if i+n >= len(b) {
			return false
		}
		for j := 1; j <= n; j++ {
			if b[i+j]&0xC0 != 0x80 {
				return false
			}
		}
		if n == 2 && b[i] == 0xE0 && b[i+1] < 0xA0 {
			return false
		}
		if n == 2 && b[i] == 0xED && b[i+1] >= 0xA0 {
			return false
		}
		if n == 3 && b[i] == 0xF0 && b[i+1] < 0x90 {
			return false
		}
		i += n + 1
	}
	return true
}

func isLoopbackOrEmpty(raw string) bool {
	return raw == "" || strings.HasPrefix(raw, "http://127.0.0.1") || strings.HasPrefix(raw, "http://localhost")
}
