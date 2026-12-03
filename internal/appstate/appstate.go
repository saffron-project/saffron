package appstate

import (
	"context"
	"encoding/json"
	"saffron/internal/apperr"
	"saffron/internal/store"
)

type Service struct{ kv *store.KV }
type Binding struct{ s *Service }

func New(db *store.DB) *Service      { return &Service{db.KV("app_state")} }
func NewBinding(s *Service) *Binding { return &Binding{s} }
func valid(k string) bool            { return k == "library" || k == "lastArticle" || k == "layout" }
func (b *Binding) Get(k string) (json.RawMessage, error) {
	if !valid(k) {
		return nil, apperr.New(apperr.Invalid, "unknown state key")
	}
	v, ok, e := b.s.kv.Get(context.Background(), "", k)
	if !ok {
		v = json.RawMessage("null")
	}
	return v, e
}
func (b *Binding) Set(k string, v json.RawMessage) error {
	if !valid(k) {
		return apperr.New(apperr.Invalid, "unknown state key")
	}
	return b.s.kv.Set(context.Background(), "", k, v)
}
