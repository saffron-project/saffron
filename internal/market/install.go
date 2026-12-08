package market

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"strings"
	"time"
)

// lockInstall serializes installs per plugin id without being held across the
// installation itself, so a concurrent caller returns locked immediately.
func (s *Service) lockInstall(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.installing[id] {
		return false
	}
	s.installing[id] = true
	return true
}
func (s *Service) unlockInstall(id string) {
	s.mu.Lock()
	delete(s.installing, id)
	s.mu.Unlock()
}

// installFromVersion downloads, verifies, unpacks and stages one index version.
func (s *Service) installFromVersion(p *indexPlugin, v *indexVersion) (plugin.Info, error) {
	zipPath, e := s.download(v.URL, v.SHA256, v.Size, 50*1024*1024)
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
	manifestMinApp := m.MinAppVersion
	if manifestMinApp == "" {
		manifestMinApp = "0.0.0"
	}
	manifestInvalid := m.ID != p.ID || m.Version != v.Version ||
		m.APIVersion != v.APIVersion || manifestMinApp != v.MinAppVersion ||
		compareAppVersion(s.appVersion, manifestMinApp) < 0
	if manifestInvalid {
		return plugin.Info{}, withParams(apperr.Invalid, "package manifest differs from the index", map[string]any{"reason": "manifest"})
	}
	kind := "community"
	if p.Official {
		kind = "official"
	}
	return s.plugins.InstallStaged(dir, plugin.Origin{Kind: kind}, plugin.Expect{ID: p.ID, Version: v.Version})
}

func (b *Binding) Install(id string) (plugin.Info, error) {
	s := b.s
	if !s.lockInstall(id) {
		return plugin.Info{}, apperr.New(apperr.Locked, "install already running")
	}
	defer s.unlockInstall(id)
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
	info, e := s.installFromVersion(p, v)
	if e != nil {
		return plugin.Info{}, e
	}
	s.finishInstall(id)
	return info, nil
}

func readManifestPreview(dir string) (manifestPreview, []byte, error) {
	var m manifestPreview
	raw, e := os.ReadFile(filepath.Join(dir, "saffron-plugin.json"))
	if e != nil {
		return m, nil, apperr.File(e)
	}
	if e = json.Unmarshal(raw, &m); e != nil {
		return m, raw, withParams(apperr.Invalid, "invalid manifest", map[string]any{"reason": "manifest"})
	}
	if !pluginIDRule.MatchString(m.ID) || m.Name == "" || !semverRule.MatchString(m.Version) {
		return m, raw, withParams(apperr.Invalid, "invalid manifest", map[string]any{"reason": "manifest"})
	}
	if e = plugin.ValidateManifest(raw); e != nil {
		return m, raw, withParams(apperr.Invalid, "invalid manifest", map[string]any{"reason": "manifest"})
	}
	return m, raw, nil
}

// normalizeURLSource strips a trailing slash or .git suffix, lowercases
// the host and drops query and fragment, for display and storage.
func normalizeURLSource(raw string) string {
	u, e := url.Parse(raw)
	if e != nil {
		return raw
	}
	u.Host = strings.ToLower(u.Host)
	u.RawQuery = ""
	u.Fragment = ""
	u.Path = strings.TrimSuffix(strings.TrimRight(u.Path, "/"), ".git")
	out := u.String()
	for len(out) > 0 && out[len(out)-1] == '/' {
		out = out[:len(out)-1]
	}
	return out
}

func (s *Service) resolveGitHubRelease(owner, repo string) (assetURL, tag string, err error) {
	api := "https://api.github.com/repos/" + owner + "/" + repo + "/releases/latest"
	ctx, cancel := fetchCtx()
	defer cancel()
	req, e := http.NewRequestWithContext(ctx, "GET", api, nil)
	if e != nil {
		return "", "", e
	}
	resp, e := s.client.Do(req)
	if e != nil {
		return "", "", transportError(api, e, os.IsTimeout(e) || ctx.Err() != nil)
	}
	defer resp.Body.Close()
	if resp.StatusCode == 403 || resp.StatusCode == 429 {
		return "", "", withParams(apperr.Network, "rate limited", map[string]any{"reason": "rate_limited"})
	}
	if resp.StatusCode == 404 {
		return "", "", apperr.New(apperr.NotFound, "no release found")
	}
	if resp.StatusCode != 200 {
		return "", "", apperr.New(apperr.Network, "release lookup failed with status "+resp.Status)
	}
	var rel struct {
		TagName string `json:"tag_name"`
		Assets  []struct {
			Name               string `json:"name"`
			BrowserDownloadURL string `json:"browser_download_url"`
			ContentType        string `json:"content_type"`
		} `json:"assets"`
	}
	if e = json.NewDecoder(io.LimitReader(resp.Body, 4*1024*1024)).Decode(&rel); e != nil {
		return "", "", apperr.Wrap(apperr.Network, "release response invalid", e)
	}
	for _, a := range rel.Assets {
		if len(a.Name) > 4 && a.Name[len(a.Name)-4:] == ".zip" && (a.ContentType == "application/zip" || a.ContentType == "application/x-zip-compressed") && a.BrowserDownloadURL != "" {
			return a.BrowserDownloadURL, rel.TagName, nil
		}
	}
	return "", "", apperr.New(apperr.NotFound, "release has no zip asset")
}

func (b *Binding) Resolve(rawURL string) (Preview, error) {
	s := b.s
	if !strictHTTPSURL(rawURL) {
		return Preview{}, withParams(apperr.Invalid, "address must be https", map[string]any{"reason": "https"})
	}
	source := normalizeURLSource(rawURL)
	downloadURL := rawURL
	if owner, repo, ok := isGitHubRepo(rawURL); ok {
		asset, _, e := s.resolveGitHubRelease(owner, repo)
		if e != nil {
			return Preview{}, e
		}
		downloadURL = asset
	}
	zipPath, e := s.download(downloadURL, "", 0, 50*1024*1024)
	if e != nil {
		return Preview{}, e
	}
	dir, e := s.unzipPackage(zipPath)
	if e != nil {
		os.Remove(zipPath)
		return Preview{}, e
	}
	m, _, e := readManifestPreview(dir)
	if e != nil {
		os.Remove(zipPath)
		os.RemoveAll(dir)
		return Preview{}, e
	}
	installed, e := s.installedLocked()
	if e != nil {
		os.Remove(zipPath)
		os.RemoveAll(dir)
		return Preview{}, e
	}
	if info, ok := installed[m.ID]; ok && info.Source == "builtin" {
		os.Remove(zipPath)
		os.RemoveAll(dir)
		return Preview{}, apperr.New(apperr.AlreadyExists, "builtin plugin id")
	}
	zf, e := os.ReadFile(zipPath)
	if e != nil {
		os.Remove(zipPath)
		os.RemoveAll(dir)
		return Preview{}, apperr.File(e)
	}
	sum := sha256Hex(zf)
	token := randomName()
	pv := &preview{dir: dir, zip: zipPath, sha256: sum, id: m.ID, name: m.Name, version: m.Version, author: m.Author, source: source, expires: s.now().Add(10 * time.Minute)}
	pv.timer = time.AfterFunc(10*time.Minute, func() {
		s.mu.Lock()
		if s.previews[token] == pv {
			s.dropPreview(token)
		}
		s.mu.Unlock()
	})
	s.mu.Lock()
	s.dropExpiredPreviewsLocked()
	s.previews[token] = pv
	s.mu.Unlock()
	out := Preview{Token: token, ID: m.ID, Name: m.Name, Version: m.Version, Author: m.Author, Source: source}
	if info, ok := installed[m.ID]; ok {
		out.Installed = info.Version
	}
	return out, nil
}

// dropPreview removes a preview while s.mu is held.
func (s *Service) dropPreview(token string) {
	if pv, ok := s.previews[token]; ok {
		if pv.timer != nil {
			pv.timer.Stop()
		}
		os.Remove(pv.zip)
		os.RemoveAll(pv.dir)
		delete(s.previews, token)
	}
}

// dropExpiredPreviewsLocked removes all expired previews while s.mu is held.
func (s *Service) dropExpiredPreviewsLocked() {
	for token, pv := range s.previews {
		if s.now().After(pv.expires) {
			s.dropPreview(token)
		}
	}
}

func (b *Binding) DiscardPreview(token string) error {
	s := b.s
	s.mu.Lock()
	defer s.mu.Unlock()
	s.dropPreview(token)
	return nil
}

func (b *Binding) InstallPreview(token string) (plugin.Info, error) {
	s := b.s
	s.mu.Lock()
	pv, ok := s.previews[token]
	if !ok || s.now().After(pv.expires) {
		s.dropPreview(token)
		s.mu.Unlock()
		return plugin.Info{}, apperr.New(apperr.NotFound, "preview expired")
	}
	if s.installing[pv.id] {
		s.mu.Unlock()
		return plugin.Info{}, apperr.New(apperr.Locked, "install already running")
	}
	// Claim the token atomically with the install lock. Once claimed, expiry or
	// cancellation cannot delete the zip from underneath this installation.
	s.installing[pv.id] = true
	delete(s.previews, token)
	if pv.timer != nil {
		pv.timer.Stop()
	}
	s.mu.Unlock()
	defer s.unlockInstall(pv.id)
	defer os.Remove(pv.zip)
	defer os.RemoveAll(pv.dir)
	zf, e := os.ReadFile(pv.zip)
	if e != nil || sha256Hex(zf) != pv.sha256 {
		return plugin.Info{}, withParams(apperr.Invalid, "staged package changed", map[string]any{"reason": "checksum"})
	}
	dir, e := s.unzipPackage(pv.zip)
	if e != nil {
		return plugin.Info{}, e
	}
	defer os.RemoveAll(dir)
	info, e := s.plugins.InstallStaged(dir, plugin.Origin{Kind: "url", Ref: pv.source}, plugin.Expect{ID: pv.id, Version: pv.version})
	if e != nil {
		return plugin.Info{}, e
	}
	s.finishInstall(pv.id)
	return info, nil
}
