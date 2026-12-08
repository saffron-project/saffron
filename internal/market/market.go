package market

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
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

// IndexURL is the compile-time default index address; the hosting location is
// still undecided. SAFFRON_MARKET_INDEX overrides it for tests.
const IndexURL = ""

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
	mu         sync.Mutex
	plugins    *plugin.Service
	appVersion string
	apiVersion int
	dir        string
	staging    string
	client     *http.Client
	emit       func(string, any)
	indexURL   string
	now        func() time.Time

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
}

func New(plugins *plugin.Service, appVersion string, apiVersion int, configDir string, client *http.Client, emit func(string, any)) (*Service, error) {
	if client == nil {
		client = &http.Client{
			Timeout: 120 * time.Second,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 10 {
					return apperr.New(apperr.Invalid, "too many redirects")
				}
				if !allowedURL(req.URL.String()) {
					return apperr.New(apperr.Invalid, "redirect target must be https")
				}
				return nil
			},
		}
	}
	if emit == nil {
		emit = func(string, any) {}
	}
	dir := filepath.Join(configDir, "market")
	s := &Service{
		plugins: plugins, appVersion: appVersion, apiVersion: apiVersion,
		dir: dir, staging: filepath.Join(dir, "staging"), client: client, emit: emit,
		indexURL: IndexURL, now: time.Now,
		previews: map[string]*preview{}, installing: map[string]bool{},
	}
	if v := os.Getenv("SAFFRON_MARKET_INDEX"); v != "" {
		s.indexURL = v
	}
	for _, d := range []string{dir, s.staging, filepath.Join(dir, "readme")} {
		if e := os.MkdirAll(d, 0700); e != nil {
			return nil, apperr.File(e)
		}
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
var semverRule = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$`)
var sha256Rule = regexp.MustCompile(`^[0-9a-f]{64}$`)

// allowedURL permits https everywhere and http only on loopback, so tests and
// end-to-end runs can use a local server.
func allowedURL(raw string) bool {
	u, e := url.Parse(raw)
	if e != nil {
		return false
	}
	if u.Scheme == "https" {
		return u.Host != ""
	}
	if u.Scheme == "http" {
		h := u.Hostname()
		return h == "127.0.0.1" || h == "localhost" || h == "::1"
	}
	return false
}

func randomName() string {
	b := make([]byte, 16)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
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
		if plugin.CompareVersions(s.appVersion, minAppVersion) < 0 {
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

func sanitizeURL(raw string) string {
	u, e := url.Parse(raw)
	if e != nil {
		return "<invalid url>"
	}
	return u.Host
}

var errNotConfigured = apperr.New(apperr.Network, "plugin index is not configured")

func withParams(c apperr.Code, m string, params map[string]any) *apperr.Error {
	e := apperr.New(c, m)
	e.Params = params
	return e
}

func isGitHubRepo(raw string) (owner, repo string, ok bool) {
	u, e := url.Parse(raw)
	if e != nil || u.Host != "github.com" {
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
