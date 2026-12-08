package market

import (
	"encoding/json"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"strings"
	"time"
)

type stateFile struct {
	LastSuccess string          `json:"lastSuccess"`
	Notified    map[string]bool `json:"notified"`
	Updates     []Update        `json:"updates"`
}

func (s *Service) loadStateLocked() {
	if s.stateLoaded {
		return
	}
	s.stateLoaded = true
	s.state = stateFile{Notified: map[string]bool{}, Updates: []Update{}}
	raw, e := os.ReadFile(filepath.Join(s.dir, "state.json"))
	if e == nil {
		json.Unmarshal(raw, &s.state)
	}
	if s.state.Notified == nil {
		s.state.Notified = map[string]bool{}
	}
	if s.state.Updates == nil {
		s.state.Updates = []Update{}
	}
}
func (s *Service) saveStateLocked() {
	raw := jsonMarshal(s.state)
	tmp := filepath.Join(s.dir, "state.json.tmp")
	if e := os.WriteFile(tmp, raw, 0600); e == nil {
		os.Rename(tmp, filepath.Join(s.dir, "state.json"))
	}
}
func (s *Service) clearUpdateLocked(id string) {
	s.loadStateLocked()
	kept := s.state.Updates[:0]
	for _, u := range s.state.Updates {
		if u.ID != id {
			kept = append(kept, u)
		}
	}
	if len(kept) != len(s.state.Updates) {
		s.state.Updates = kept
		s.saveStateLocked()
	}
}

func (b *Binding) Updates() ([]Update, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loadStateLocked()
	installed, e := s.installedLocked()
	if e != nil {
		return nil, e
	}
	out := make([]Update, 0, len(s.state.Updates))
	changed := false
	for _, u := range s.state.Updates {
		info, ok := installed[u.ID]
		if !ok || info.Version != u.From ||
			(info.Origin.Kind != "official" && info.Origin.Kind != "community" && info.Origin.Kind != "url") {
			changed = true
			continue
		}
		u.Notify = false
		out = append(out, u)
	}
	if changed {
		s.state.Updates = append([]Update{}, out...)
		s.saveStateLocked()
	}
	return out, nil
}

// refreshUpdatesEvent re-emits the current update count after installs.
func (s *Service) refreshUpdatesEvent() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loadStateLocked()
	s.emitUpdates(s.state.Updates, nil)
}

func (b *Binding) CheckUpdates(auto bool) (CheckResult, error) {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	s.loadStateLocked()
	if auto && s.state.LastSuccess != "" {
		if t, e := time.Parse(time.RFC3339, s.state.LastSuccess); e == nil && s.now().Sub(t) < 24*time.Hour {
			out := CheckResult{Updates: append([]Update{}, s.state.Updates...), CheckedAt: s.state.LastSuccess, Skipped: true}
			s.emitUpdates(out.Updates, nil)
			return out, nil
		}
	}
	if _, e := s.catalogLocked(true); e != nil {
		return CheckResult{}, e
	}
	installed, e := s.installedLocked()
	if e != nil {
		return CheckResult{}, e
	}
	doc, _ := s.loadIndexLocked()
	inIndex := map[string]*indexPlugin{}
	if doc != nil {
		for i := range doc.Plugins {
			inIndex[doc.Plugins[i].ID] = &doc.Plugins[i]
		}
	}
	updates := []Update{}
	notify := []string{}
	checkedAt := s.now().UTC().Format(time.RFC3339)
	for id, info := range installed {
		if info.Source == "builtin" {
			continue
		}
		switch info.Origin.Kind {
		case "official", "community":
			p := inIndex[id]
			if p == nil {
				continue
			}
			kind := "community"
			if p.Official {
				kind = "official"
			}
			if kind != info.Origin.Kind {
				s.plugins.SetOrigin(id, plugin.Origin{Kind: kind})
				info.Origin = plugin.Origin{Kind: kind}
			}
			v := s.latestCompatible(p)
			if v != nil && plugin.CompareVersions(v.Version, info.Version) > 0 {
				updates = append(updates, Update{ID: id, From: info.Version, To: v.Version})
			}
		case "url":
			owner, repo, ok := isGitHubRepo(info.Origin.Ref)
			if !ok {
				continue
			}
			_, tag, e := s.resolveGitHubRelease(owner, repo)
			if e != nil {
				continue
			}
			version := strings.TrimPrefix(tag, "v")
			if semverRule.MatchString(version) && plugin.CompareVersions(version, info.Version) > 0 {
				updates = append(updates, Update{ID: id, From: info.Version, To: version})
			}
		}
	}
	for i := range updates {
		key := updates[i].ID + "@" + updates[i].To
		if !s.state.Notified[key] {
			updates[i].Notify = true
			notify = append(notify, updates[i].ID)
			s.state.Notified[key] = true
		}
	}
	s.state.LastSuccess = checkedAt
	stored := make([]Update, len(updates))
	copy(stored, updates)
	for i := range stored {
		stored[i].Notify = false
	}
	s.state.Updates = stored
	s.saveStateLocked()
	s.emitUpdates(updates, notify)
	return CheckResult{Updates: append([]Update{}, updates...), CheckedAt: checkedAt}, nil
}

func (b *Binding) Update(id string) (plugin.Info, error) {
	s := b.s
	s.mu.Lock()
	if !s.lockInstall(id) {
		s.mu.Unlock()
		return plugin.Info{}, apperr.New(apperr.Locked, "install already running")
	}
	defer func() { s.unlockInstall(id); s.mu.Unlock() }()
	installed, e := s.installedLocked()
	if e != nil {
		return plugin.Info{}, e
	}
	info, ok := installed[id]
	if !ok {
		return plugin.Info{}, apperr.New(apperr.NotFound, "plugin not installed")
	}
	switch info.Origin.Kind {
	case "official", "community":
		p, _ := s.findVersion(id, "")
		if p == nil {
			return plugin.Info{}, apperr.New(apperr.NotFound, "plugin not in index")
		}
		v := s.latestCompatible(p)
		if v == nil {
			return plugin.Info{}, apperr.New(apperr.Unsupported, "no compatible version")
		}
		if plugin.CompareVersions(v.Version, info.Version) <= 0 {
			return plugin.Info{}, apperr.New(apperr.NotFound, "no newer version")
		}
		out, e := s.installFromVersion(p, v)
		if e == nil {
			s.clearUpdateLocked(id)
			go s.refreshUpdatesEvent()
		}
		return out, e
	case "url":
		owner, repo, ok := isGitHubRepo(info.Origin.Ref)
		if !ok {
			return plugin.Info{}, apperr.New(apperr.Unsupported, "direct links do not update")
		}
		asset, _, e := s.resolveGitHubRelease(owner, repo)
		if e != nil {
			return plugin.Info{}, e
		}
		zipPath, e := s.download(asset, "", 0, 50*1024*1024)
		if e != nil {
			return plugin.Info{}, e
		}
		defer os.Remove(zipPath)
		dir, e := s.unzipPackage(zipPath)
		if e != nil {
			return plugin.Info{}, e
		}
		defer os.RemoveAll(dir)
		m, _, e := readManifestPreview(dir)
		if e != nil {
			return plugin.Info{}, e
		}
		if plugin.CompareVersions(m.Version, info.Version) <= 0 {
			return plugin.Info{}, apperr.New(apperr.Invalid, "release is not newer")
		}
		out, e := s.plugins.InstallStaged(dir, plugin.Origin{Kind: "url", Ref: info.Origin.Ref}, plugin.Expect{ID: id, Version: m.Version})
		if e == nil {
			s.clearUpdateLocked(id)
			go s.refreshUpdatesEvent()
		}
		return out, e
	default:
		return plugin.Info{}, apperr.New(apperr.Unsupported, "this source does not update")
	}
}
