package market

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"strings"
	"time"
	"unicode/utf8"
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
type indexPluginRaw struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Author      string            `json:"author"`
	Description string            `json:"description"`
	Type        string            `json:"type"`
	Repository  string            `json:"repository"`
	Official    bool              `json:"official"`
	Versions    []json.RawMessage `json:"versions"`
}
type indexDocRaw struct {
	Schema      int               `json:"schema"`
	GeneratedAt string            `json:"generatedAt"`
	Plugins     []json.RawMessage `json:"plugins"`
}
type indexDoc struct {
	Schema      int           `json:"schema"`
	GeneratedAt string        `json:"generatedAt"`
	Plugins     []indexPlugin `json:"plugins"`
}

// parseIndex validates the document and drops invalid entries one at a time.
func parseIndex(raw []byte, testHTTP bool) (*indexDoc, error) {
	if len(raw) > 10*1024*1024 {
		return nil, apperr.New(apperr.Invalid, "index larger than 10 MB")
	}
	var wire indexDocRaw
	if e := json.Unmarshal(raw, &wire); e != nil {
		return nil, apperr.Wrap(apperr.Invalid, "index is not valid JSON", e)
	}
	if wire.Schema != 1 {
		return nil, apperr.New(apperr.Invalid, "index schema not supported")
	}
	if _, e := time.Parse(time.RFC3339, wire.GeneratedAt); e != nil {
		return nil, apperr.New(apperr.Invalid, "index generation time is invalid")
	}
	doc := &indexDoc{Schema: wire.Schema, GeneratedAt: wire.GeneratedAt}
	for _, rawPlugin := range wire.Plugins {
		var rp indexPluginRaw
		if e := json.Unmarshal(rawPlugin, &rp); e != nil {
			slog.Warn("market: dropping invalid index entry", "error", e)
			continue
		}
		p := indexPlugin{
			ID:          rp.ID,
			Name:        rp.Name,
			Author:      rp.Author,
			Description: rp.Description,
			Type:        rp.Type,
			Repository:  rp.Repository,
			Official:    rp.Official,
		}
		if !validIndexPlugin(p) {
			slog.Warn("market: dropping invalid index entry", "id", p.ID)
			continue
		}
		for _, rawVersion := range rp.Versions {
			var v indexVersion
			if e := json.Unmarshal(rawVersion, &v); e != nil {
				slog.Warn("market: dropping invalid index version", "id", p.ID, "error", e)
				continue
			}
			if validIndexVersion(v, testHTTP) {
				p.Versions = append(p.Versions, v)
			} else {
				slog.Warn("market: dropping invalid index version", "id", p.ID, "version", v.Version)
			}
		}
		if len(p.Versions) == 0 {
			slog.Warn("market: dropping index entry without valid versions", "id", p.ID)
			continue
		}
		doc.Plugins = append(doc.Plugins, p)
	}
	return doc, nil
}
func validIndexPlugin(p indexPlugin) bool {
	if !pluginIDRule.MatchString(p.ID) || p.Name == "" || p.Author == "" {
		return false
	}
	switch p.Type {
	case "editor", "publish", "feature", "theme":
	default:
		return false
	}
	if utf8.RuneCountInString(p.Description) > 200 {
		return false
	}
	return validRepositoryURL(p.Repository)
}

func validRepositoryURL(raw string) bool {
	u, e := url.Parse(raw)
	if e != nil || u.Scheme != "https" || u.Host != "github.com" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	return len(parts) == 2 && parts[0] != "" && parts[1] != ""
}

func validIndexVersion(v indexVersion, testHTTP bool) bool {
	if !semverRule.MatchString(v.Version) || v.APIVersion <= 0 || !semverRule.MatchString(v.MinAppVersion) {
		return false
	}
	if !secureURL(v.URL, testHTTP) || !sha256Rule.MatchString(v.SHA256) || v.Size <= 0 || v.Size > 50*1024*1024 {
		return false
	}
	if _, e := time.Parse(time.RFC3339, v.PublishedAt); e != nil {
		return false
	}
	if v.Readme != nil && (!secureURL(v.Readme.URL, testHTTP) || !sha256Rule.MatchString(v.Readme.SHA256) || v.Readme.Size <= 0 || v.Readme.Size > 512*1024) {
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
	if !secureURL(s.indexURL, s.testHTTP) {
		return nil, false, withParams(apperr.Invalid, "index address must be https", map[string]any{"reason": "https"})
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
		return nil, false, transportError(s.indexURL, e, os.IsTimeout(e) || ctx.Err() != nil)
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
		return nil, false, transportError(s.indexURL, e, ctx.Err() != nil)
	}
	if len(raw) > 10*1024*1024 {
		return nil, false, apperr.New(apperr.Invalid, "index larger than 10 MB")
	}
	if _, e = parseIndex(raw, s.testHTTP); e != nil {
		return nil, false, e
	}
	if et := resp.Header.Get("ETag"); et != "" && !strings.ContainsAny(et, "\r\n") {
		s.etag = et
		if e = os.WriteFile(filepath.Join(s.dir, "index.etag"), []byte(et), 0600); e != nil {
			return nil, false, apperr.File(e)
		}
	} else {
		s.etag = ""
		os.Remove(filepath.Join(s.dir, "index.etag"))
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
	doc, e := parseIndex(raw, s.testHTTP)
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

func (s *Service) catalogLocked(refresh bool) (Catalog, bool, error) {
	stale := false
	fetched := false
	if refresh || s.index == nil && len(s.cachedRaw()) == 0 {
		raw, ok, e := s.fetchIndex()
		if e != nil {
			if _, cerr := s.loadIndexLocked(); cerr != nil {
				return Catalog{}, false, e
			}
			stale = true
		} else if ok {
			doc, e := parseIndex(raw, s.testHTTP)
			if e != nil {
				if _, cerr := s.loadIndexLocked(); cerr != nil {
					return Catalog{}, false, e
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
		return Catalog{}, false, e
	}
	if !fetched && !refresh {
		stale = true
	}
	if refresh && !fetched && !stale {
		stale = false
	}
	installed, e := s.installedLocked()
	if e != nil {
		return Catalog{}, false, e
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
	return out, fetched, nil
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
	s.indexMu.Lock()
	defer s.indexMu.Unlock()
	cat, _, e := s.catalogLocked(refresh)
	return cat, e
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
	s.indexMu.Lock()
	p, _ := s.findVersion(id, "")
	if p == nil {
		s.indexMu.Unlock()
		return "", apperr.New(apperr.NotFound, "plugin not in index")
	}
	v := s.latestCompatible(p)
	s.indexMu.Unlock()
	if v == nil || v.Readme == nil {
		return "", nil
	}
	meta := *v.Readme
	cache := filepath.Join(s.dir, "readme", id+"@"+v.Version+".md")
	if raw, e := os.ReadFile(cache); e == nil && sha256Hex(raw) == meta.SHA256 && utf8.Valid(raw) {
		return string(raw), nil
	}
	raw, e := s.download(meta.URL, meta.SHA256, meta.Size, 512*1024)
	if e != nil {
		var appErr *apperr.Error
		if errors.As(e, &appErr) && appErr.Code == apperr.Invalid {
			if _, ok := appErr.Params["limitMB"]; ok {
				return "", withParams(apperr.Invalid, "readme is too large", map[string]any{"reason": "readme"})
			}
		}
		return "", e
	}
	defer os.Remove(raw)
	content, e := os.ReadFile(raw)
	if e != nil {
		return "", apperr.File(e)
	}
	if !utf8.Valid(content) {
		return "", withParams(apperr.Invalid, "readme is not valid UTF-8", map[string]any{"reason": "readme"})
	}
	tmp := cache + ".tmp"
	if e = os.WriteFile(tmp, content, 0600); e != nil {
		return "", apperr.File(e)
	}
	if e = os.Rename(tmp, cache); e != nil {
		os.Remove(tmp)
		return "", apperr.File(e)
	}
	return string(content), nil
}

// pruneReadmeCache removes cached README files that no longer belong to the
// latest compatible version of any index entry.
func (s *Service) pruneReadmeCache(doc *indexDoc) {
	if doc == nil {
		return
	}
	keep := map[string]bool{}
	for i := range doc.Plugins {
		if v := s.latestCompatible(&doc.Plugins[i]); v != nil && v.Readme != nil {
			keep[doc.Plugins[i].ID+"@"+v.Version+".md"] = true
		}
	}
	entries, e := os.ReadDir(filepath.Join(s.dir, "readme"))
	if e != nil {
		return
	}
	for _, entry := range entries {
		if !entry.IsDir() && !keep[entry.Name()] {
			os.Remove(filepath.Join(s.dir, "readme", entry.Name()))
		}
	}
}
