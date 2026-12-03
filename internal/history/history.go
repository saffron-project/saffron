package history

import (
	"go.yaml.in/yaml/v3"
	"log/slog"
	"net/url"
	"saffron/internal/apperr"
	"saffron/internal/document"
	"sort"
	"strings"
	"time"
)

type Record struct {
	Platform string `json:"platform" yaml:"platform"`
	Account  string `json:"account" yaml:"account"`
	At       string `json:"at" yaml:"at"`
	URL      string `json:"url" yaml:"url"`
	ID       string `json:"id,omitempty" yaml:"id,omitempty"`
	Status   string `json:"status,omitempty" yaml:"status,omitempty"`
}
type Service struct{ doc *document.Service }
type Binding struct{ s *Service }

func New(doc *document.Service) *Service { return &Service{doc} }
func NewBinding(s *Service) *Binding     { return &Binding{s} }
func valid(r Record) bool {
	u, e := url.Parse(r.URL)
	_, t := time.Parse(time.RFC3339, r.At)
	return strings.TrimSpace(r.Platform) != "" && strings.TrimSpace(r.Account) != "" && e == nil && u.Host != "" && (u.Scheme == "http" || u.Scheme == "https") && t == nil
}
func (b *Binding) List(path string) ([]Record, error) {
	d, e := b.s.doc.Read(path)
	if e != nil {
		return nil, e
	}
	out := []Record{}
	if s, ok := d.Meta["saffron"].(map[string]any); ok {
		if list, ok := s["publish"].([]any); ok {
			for _, v := range list {
				var n yaml.Node
				var r Record
				if n.Encode(v) == nil && n.Decode(&r) == nil && valid(r) {
					out = append(out, r)
				} else {
					slog.Warn("invalid publish record skipped", "path", path)
				}
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, _ := time.Parse(time.RFC3339, out[i].At)
		c, _ := time.Parse(time.RFC3339, out[j].At)
		return a.After(c)
	})
	return out, nil
}
func field(n *yaml.Node, key string) *yaml.Node {
	for i := 0; i < len(n.Content); i += 2 {
		if n.Content[i].Value == key {
			return n.Content[i+1]
		}
	}
	return nil
}
func add(n *yaml.Node, key string, v *yaml.Node) {
	n.Content = append(n.Content, &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: key}, v)
}
func (b *Binding) Add(path string, r Record) error {
	if r.At == "" {
		r.At = time.Now().Format(time.RFC3339)
	}
	if !valid(r) {
		return apperr.New(apperr.Invalid, "invalid publish record")
	}
	return b.s.doc.UpdateFrontMatter(path, func(m *yaml.Node) error {
		s := field(m, "saffron")
		if s == nil {
			s = &yaml.Node{Kind: yaml.MappingNode, Tag: "!!map"}
			add(m, "saffron", s)
		}
		if s.Kind != yaml.MappingNode {
			return apperr.New(apperr.Invalid, "saffron must be a mapping")
		}
		p := field(s, "publish")
		if p == nil {
			p = &yaml.Node{Kind: yaml.SequenceNode, Tag: "!!seq"}
			add(s, "publish", p)
		}
		if p.Kind != yaml.SequenceNode {
			return apperr.New(apperr.Invalid, "publish must be a sequence")
		}
		var n yaml.Node
		if e := n.Encode(r); e != nil {
			return apperr.Wrap(apperr.Invalid, "cannot encode record", e)
		}
		p.Content = append(p.Content, &n)
		return nil
	})
}
