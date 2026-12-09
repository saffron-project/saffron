package settings

import (
	"context"
	"encoding/json"
	"regexp"
	"saffron/internal/apperr"
	"saffron/internal/proxyconfig"
	"saffron/internal/store"
	"strings"
	"sync"
)

type Service struct {
	mu   sync.Mutex
	kv   *store.KV
	emit func(string, any)
}
type Binding struct{ s *Service }

func New(db *store.DB, emit func(string, any)) *Service {
	if emit == nil {
		emit = func(string, any) {}
	}
	return &Service{kv: db.KV("settings"), emit: emit}
}
func NewBinding(s *Service) *Binding { return &Binding{s} }

func (s *Service) Get(scope, key string) (json.RawMessage, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok, e := s.kv.Get(context.Background(), scope, key)
	if e != nil || ok || scope != "core" {
		return v, ok, e
	}
	if v, ok = defaults[key]; ok {
		return append(json.RawMessage(nil), v...), true, nil
	}
	return nil, false, nil
}

var idPattern = regexp.MustCompile(`^[a-z0-9]+(\.[a-z0-9-]+)+$`)
var themePattern = regexp.MustCompile(`^[a-z0-9]+(\.[a-z0-9-]+)+/[a-z0-9-]+$`)
var defaults = map[string]json.RawMessage{"theme": json.RawMessage(`"system"`), "editor": json.RawMessage(`"saffron.editor"`), "statusBar.visible": json.RawMessage(`true`), "plugins.autoCheckUpdates": json.RawMessage(`true`), "network.proxy": json.RawMessage(`{"mode":"inherit"}`), "update.source": json.RawMessage(`{"channel":"stable","mode":"default"}`)}

func (b *Binding) GetAll(scope string) (map[string]json.RawMessage, error) {
	b.s.mu.Lock()
	defer b.s.mu.Unlock()
	m, e := b.s.kv.All(context.Background(), scope)
	if e == nil && scope == "core" {
		for k, v := range defaults {
			if _, ok := m[k]; !ok {
				m[k] = append(json.RawMessage(nil), v...)
			}
		}
	}
	return m, e
}
func (b *Binding) Set(scope, key string, v json.RawMessage) error {
	b.s.mu.Lock()
	defer b.s.mu.Unlock()
	if scope == "core" {
		if _, ok := defaults[key]; !ok {
			return apperr.New(apperr.Invalid, "unknown setting")
		}
		var x any
		if json.Unmarshal(v, &x) != nil {
			return apperr.New(apperr.Invalid, "invalid setting")
		}
		switch key {
		case "statusBar.visible", "plugins.autoCheckUpdates":
			if _, ok := x.(bool); !ok {
				return apperr.New(apperr.Invalid, "expected boolean")
			}
		case "network.proxy":
			if _, e := proxyconfig.ParseJSON(v); e != nil {
				return e
			}
		case UpdateSourceSettingKey:
			if _, e := ParseUpdateSourceJSON(v); e != nil {
				return e
			}
		default:
			s, ok := x.(string)
			if !ok || strings.TrimSpace(s) == "" || ((key == "theme" && s != "system" && !themePattern.MatchString(s)) || (key == "editor" && !idPattern.MatchString(s))) {
				return apperr.New(apperr.Invalid, "invalid setting string")
			}
		}
	}
	if e := b.s.kv.Set(context.Background(), scope, key, v); e != nil {
		return e
	}
	b.s.emit("settings:changed", map[string]any{"scope": scope, "key": key, "value": v})
	return nil
}
func (b *Binding) Reset(scope, key string) error {
	b.s.mu.Lock()
	defer b.s.mu.Unlock()
	if scope == "core" {
		if _, ok := defaults[key]; !ok {
			return apperr.New(apperr.Invalid, "unknown setting")
		}
	}
	if e := b.s.kv.Delete(context.Background(), scope, key); e != nil {
		return e
	}
	var v json.RawMessage = json.RawMessage("null")
	if scope == "core" {
		v = defaults[key]
	}
	b.s.emit("settings:changed", map[string]any{"scope": scope, "key": key, "value": v})
	return nil
}
