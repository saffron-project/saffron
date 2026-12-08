package market

import (
	"encoding/json"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"sort"
	"strings"
	"time"
)

type stateFile struct {
	LastSuccess string          `json:"lastSuccess"`
	Notified    map[string]bool `json:"notified"`
	Updates     []Update        `json:"updates"`
}

// loadStateLocked loads state.json while s.mu is held.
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

// saveStateLocked writes state.json atomically while s.mu is held.
func (s *Service) saveStateLocked() {
	raw := jsonMarshal(s.state)
	tmp := filepath.Join(s.dir, "state.json.tmp")
	if e := os.WriteFile(tmp, raw, 0600); e == nil {
		os.Rename(tmp, filepath.Join(s.dir, "state.json"))
	}
}

// clearUpdateLocked removes one plugin's stored update while s.mu is held.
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

// finishInstall clears a successful install or update and emits the current
// count without holding market state locks across plugin or event calls.
func (s *Service) finishInstall(id string) {
	s.mu.Lock()
	s.clearUpdateLocked(id)
	updates := append([]Update{}, s.state.Updates...)
	s.mu.Unlock()
	s.emitUpdates(updates, nil)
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

func (b *Binding) CheckUpdates(auto bool) (CheckResult, error) {
	s := b.s
	s.checkMu.Lock()
	defer s.checkMu.Unlock()

	s.mu.Lock()
	s.loadStateLocked()
	if auto && s.state.LastSuccess != "" {
		if t, e := time.Parse(time.RFC3339, s.state.LastSuccess); e == nil && s.now().Sub(t) < 24*time.Hour {
			out := CheckResult{Updates: append([]Update{}, s.state.Updates...), CheckedAt: s.state.LastSuccess, Skipped: true}
			s.mu.Unlock()
			s.emitUpdates(out.Updates, nil)
			return out, nil
		}
	}
	previous := append([]Update{}, s.state.Updates...)
	s.mu.Unlock()

	// Refresh the index first. A stale cache may still be used for comparisons,
	// but only a successful network refresh counts as a successful check.
	s.indexMu.Lock()
	_, freshIndex, indexErr := s.catalogLocked(true)
	doc, docErr := s.loadIndexLocked()
	if docErr != nil {
		doc = nil
	}
	s.indexMu.Unlock()

	installed, e := s.installedLocked()
	if e != nil {
		return CheckResult{}, e
	}
	inIndex := map[string]*indexPlugin{}
	if doc != nil {
		for i := range doc.Plugins {
			inIndex[doc.Plugins[i].ID] = &doc.Plugins[i]
		}
	}

	updates := []Update{}
	checked := map[string]bool{}
	sourceSuccess := freshIndex
	var firstFailure error
	if indexErr != nil {
		firstFailure = indexErr
	} else if !freshIndex {
		firstFailure = apperr.New(apperr.Network, "index refresh failed")
	}

	for id, info := range installed {
		if info.Source == "builtin" {
			continue
		}
		switch info.Origin.Kind {
		case "official", "community":
			if !freshIndex {
				continue
			}
			checked[id] = true
			p := inIndex[id]
			if p == nil {
				continue
			}
			kind := "community"
			if p.Official {
				kind = "official"
			}
			if kind != info.Origin.Kind {
				if e := s.plugins.SetOrigin(id, plugin.Origin{Kind: kind}); e == nil {
					info.Origin = plugin.Origin{Kind: kind}
				}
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
				if firstFailure == nil {
					firstFailure = e
				}
				continue
			}
			checked[id] = true
			sourceSuccess = true
			version := strings.TrimPrefix(tag, "v")
			if semverRule.MatchString(version) && plugin.CompareVersions(version, info.Version) > 0 {
				updates = append(updates, Update{ID: id, From: info.Version, To: version})
			}
		}
	}

	if !sourceSuccess {
		if firstFailure != nil && (apperr.CodeOf(firstFailure) == apperr.Network || apperr.CodeOf(firstFailure) == apperr.Timeout) {
			return CheckResult{}, firstFailure
		}
		return CheckResult{}, apperr.New(apperr.Network, "all update checks failed")
	}

	// Sources that failed keep their previously stored update. Sources that
	// were checked successfully and no longer have an update are cleared.
	for _, old := range previous {
		if checked[old.ID] {
			continue
		}
		updates = append(updates, old)
	}

	// Re-read installed versions before writing the result. This closes the
	// race with a concurrent install: either this validation observes the new
	// version, or finishInstall runs afterwards and clears the stale entry.
	current, e := s.installedLocked()
	if e != nil {
		return CheckResult{}, e
	}
	valid := updates[:0]
	for _, u := range updates {
		info, ok := current[u.ID]
		if ok && info.Version == u.From {
			valid = append(valid, u)
		}
	}
	updates = valid
	sort.Slice(updates, func(i, j int) bool { return updates[i].ID < updates[j].ID })

	checkedAt := s.now().UTC().Format(time.RFC3339)
	notify := []string{}
	s.mu.Lock()
	s.loadStateLocked()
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
	s.mu.Unlock()

	if doc != nil {
		s.pruneReadmeCache(doc)
	}
	s.emitUpdates(updates, notify)
	return CheckResult{Updates: append([]Update{}, updates...), CheckedAt: checkedAt}, nil
}

func (b *Binding) Update(id string) (plugin.Info, error) {
	s := b.s
	if !s.lockInstall(id) {
		return plugin.Info{}, apperr.New(apperr.Locked, "install already running")
	}
	defer s.unlockInstall(id)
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
		s.indexMu.Lock()
		p, _ := s.findVersion(id, "")
		var v *indexVersion
		if p != nil {
			v = s.latestCompatible(p)
		}
		s.indexMu.Unlock()
		if p == nil {
			return plugin.Info{}, apperr.New(apperr.NotFound, "plugin not in index")
		}
		if v == nil {
			return plugin.Info{}, apperr.New(apperr.Unsupported, "no compatible version")
		}
		if plugin.CompareVersions(v.Version, info.Version) <= 0 {
			return plugin.Info{}, apperr.New(apperr.NotFound, "no newer version")
		}
		out, e := s.installFromVersion(p, v)
		if e == nil {
			s.finishInstall(id)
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
		if m.ID != id {
			return plugin.Info{}, withParams(apperr.Invalid, "release plugin id differs", map[string]any{"reason": "manifest"})
		}
		if plugin.CompareVersions(m.Version, info.Version) <= 0 {
			return plugin.Info{}, apperr.New(apperr.Invalid, "release is not newer")
		}
		out, e := s.plugins.InstallStaged(dir, plugin.Origin{Kind: "url", Ref: info.Origin.Ref}, plugin.Expect{ID: id, Version: m.Version})
		if e == nil {
			s.finishInstall(id)
		}
		return out, e
	default:
		return plugin.Info{}, apperr.New(apperr.Unsupported, "this source does not update")
	}
}
