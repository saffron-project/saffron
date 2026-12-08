package market

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"saffron/internal/apperr"
	"saffron/internal/plugin"
	"strings"
	"sync"
	"time"
)

// IndexURL is the compile-time default index address.
// SAFFRON_MARKET_INDEX overrides it for tests.
const IndexURL = "https://saffron-project.github.io/saffron-plugins/index.json"

type Package struct {
	Version       string `json:"version"`
	APIVersion    int    `json:"apiVersion"`
	MinAppVersion string `json:"minAppVersion"`
	PublishedAt   string `json:"publishedAt"`
	Size          int64  `json:"size"`
}
type Entry struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Author      string   `json:"author"`
	Description string   `json:"description"`
	Type        string   `json:"type"`
	Repository  string   `json:"repository"`
	Official    bool     `json:"official"`
	Latest      *Package `json:"latest"`
	Installed   string   `json:"installed,omitempty"`
	State       string   `json:"state"`
}
type Catalog struct {
	Entries   []Entry `json:"entries"`
	FetchedAt string  `json:"fetchedAt"`
	Stale     bool    `json:"stale"`
}
type Preview struct {
	Token     string `json:"token"`
	ID        string `json:"id"`
	Name      string `json:"name"`
	Version   string `json:"version"`
	Author    string `json:"author"`
	Source    string `json:"source"`
	Installed string `json:"installed,omitempty"`
}
type Update struct {
	ID     string `json:"id"`
	From   string `json:"from"`
	To     string `json:"to"`
	Notify bool   `json:"notify"`
}
type CheckResult struct {
	Updates   []Update `json:"updates"`
	CheckedAt string   `json:"checkedAt"`
	Skipped   bool     `json:"skipped"`
}

type Service struct {
	// mu protects state.json, previews and the per-plugin install locks. It is
	// never held across network requests, so a concurrent install can observe
	// an existing lock and return locked instead of queuing behind it.
	mu sync.Mutex
	// indexMu protects the index cache and serializes index refreshes.
	indexMu sync.Mutex
	// checkMu serializes update checks without blocking installs or previews.
	checkMu     sync.Mutex
	plugins     *plugin.Service
	appVersion  string
	apiVersion  int
	dir         string
	staging     string
	client      *http.Client
	emit        func(string, any)
	indexURL    string
	testHTTP    bool
	now         func() time.Time
	index       *indexDoc // parsed index currently in memory
	fetchedAt   time.Time // when index was fetched successfully
	etag        string
	state       stateFile
	stateLoaded bool
	previews    map[string]*preview
	installing  map[string]bool
}

type preview struct {
	dir, zip, sha256          string
	id, name, version, author string
	source                    string
	expires                   time.Time
	timer                     *time.Timer
}

func New(plugins *plugin.Service, appVersion string, apiVersion int, configDir string, client *http.Client, emit func(string, any)) (*Service, error) {
	if emit == nil {
		emit = func(string, any) {}
	}
	dir := filepath.Join(configDir, "market")
	s := &Service{
		plugins: plugins, appVersion: appVersion, apiVersion: apiVersion,
		dir: dir, staging: filepath.Join(dir, "staging"), emit: emit,
		indexURL: IndexURL, now: time.Now,
		previews: map[string]*preview{}, installing: map[string]bool{},
	}
	if v := os.Getenv("SAFFRON_MARKET_INDEX"); v != "" {
		s.indexURL = v
	}
	// Plain HTTP is never accepted for user-entered package URLs. A loopback
	// HTTP index is accepted only in the explicit test configuration, and only
	// then may index-provided test assets also use loopback HTTP.
	s.testHTTP = isLoopbackHTTP(s.indexURL)
	if client == nil {
		client = &http.Client{}
	}
	wrapped := *client
	if wrapped.Timeout == 0 || wrapped.Timeout > 120*time.Second {
		wrapped.Timeout = 120 * time.Second
	}
	baseRedirect := wrapped.CheckRedirect
	wrapped.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return apperr.New(apperr.Network, "too many redirects")
		}
		if !secureURL(req.URL.String(), s.testHTTP) {
			return withParams(apperr.Invalid, "redirect target must be https", map[string]any{"reason": "https"})
		}
		if baseRedirect != nil {
			return baseRedirect(req, via)
		}
		return nil
	}
	s.client = &wrapped
	for _, d := range []string{dir, s.staging, filepath.Join(dir, "readme")} {
		if e := os.MkdirAll(d, 0700); e != nil {
			return nil, apperr.File(e)
		}
	}
	if raw, e := os.ReadFile(filepath.Join(dir, "index.etag")); e == nil {
		s.etag = strings.TrimSpace(string(raw))
	}
	// Clean up staging leftovers from previous runs.
	entries, e := os.ReadDir(s.staging)
	if e != nil {
		return nil, apperr.File(e)
	}
	for _, entry := range entries {
		if e = os.RemoveAll(filepath.Join(s.staging, entry.Name())); e != nil {
			return nil, apperr.File(e)
		}
	}
	return s, nil
}
func NewBinding(s *Service) *Binding { return &Binding{s} }

type Binding struct{ s *Service }

var pluginIDRule = regexp.MustCompile(`^[a-z0-9]+(\.[a-z0-9-]+)+$`)
var semverRule = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-((0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?(\+([0-9a-zA-Z-]+(\.[0-9a-zA-Z-]+)*))?$`)
var sha256Rule = regexp.MustCompile(`^[0-9a-f]{64}$`)

// secureURL accepts HTTPS. Loopback HTTP is accepted only when the service was
// explicitly configured with a loopback HTTP index for tests or end-to-end runs.
func secureURL(raw string, testHTTP bool) bool {
	u, e := url.Parse(raw)
	if e != nil || u.User != nil || u.Host == "" {
		return false
	}
	if u.Scheme == "https" {
		return true
	}
	return testHTTP && u.Scheme == "http" && loopbackHost(u.Hostname())
}

func strictHTTPSURL(raw string) bool {
	u, e := url.Parse(raw)
	return e == nil && u.Scheme == "https" && u.Host != "" && u.User == nil
}

func loopbackHost(host string) bool {
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

func isLoopbackHTTP(raw string) bool {
	u, e := url.Parse(raw)
	return e == nil && u.Scheme == "http" && loopbackHost(u.Hostname())
}

func randomName() string {
	b := make([]byte, 16)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}

// compareAppVersion treats development application builds as the highest
// version. Plugin versions themselves always use strict semver precedence.
func compareAppVersion(appVersion, required string) int {
	withoutBuild := strings.SplitN(appVersion, "+", 2)[0]
	if strings.HasSuffix(withoutBuild, "-dev") {
		return 1
	}
	return plugin.CompareVersions(appVersion, required)
}

// compatible reports whether a package version can run on this build.
func (s *Service) compatible(apiVersion int, minAppVersion, version string) bool {
	if apiVersion != s.apiVersion || !semverRule.MatchString(version) {
		return false
	}
	if minAppVersion != "" && minAppVersion != "0.0.0" {
		if !semverRule.MatchString(minAppVersion) {
			return false
		}
		if compareAppVersion(s.appVersion, minAppVersion) < 0 {
			return false
		}
	}
	return true
}

func (s *Service) emitUpdates(updates []Update, notify []string) {
	if notify == nil {
		notify = []string{}
	}
	s.emit("market:updates", map[string]any{"count": len(updates), "notify": notify})
}

func fetchCtx() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 120*time.Second)
}

// requestFailure deliberately discards the transport error text: net/http can
// embed the complete URL, including userinfo or query credentials, in several
// nested error forms. Keep only the safe endpoint and a fixed diagnostic.
func requestFailure(code apperr.Code, message, rawURL string) *apperr.Error {
	out := apperr.New(code, message)
	if u, e := url.Parse(rawURL); e == nil {
		safe := &url.URL{Scheme: u.Scheme, Host: u.Host, Path: u.Path}
		out.Detail = safe.String() + ": request could not be completed"
	} else {
		out.Detail = "request could not be completed"
	}
	return out
}

func transportError(rawURL string, err error, timeout bool) error {
	var appErr *apperr.Error
	if errors.As(err, &appErr) {
		return appErr
	}
	if timeout {
		return requestFailure(apperr.Timeout, "request timed out", rawURL)
	}
	return requestFailure(apperr.Network, "network request failed", rawURL)
}

var errNotConfigured = apperr.New(apperr.Network, "plugin index is not configured")

func withParams(c apperr.Code, m string, params map[string]any) *apperr.Error {
	e := apperr.New(c, m)
	e.Params = params
	return e
}

func isGitHubRepo(raw string) (owner, repo string, ok bool) {
	u, e := url.Parse(raw)
	if e != nil || strings.ToLower(u.Hostname()) != "github.com" || u.Port() != "" {
		return "", "", false
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) != 2 {
		return "", "", false
	}
	owner, repo = parts[0], strings.TrimSuffix(parts[1], ".git")
	if owner == "" || repo == "" {
		return "", "", false
	}
	return owner, repo, true
}

func jsonMarshal(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}
