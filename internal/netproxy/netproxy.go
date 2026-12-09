package netproxy

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"saffron/internal/apperr"
	"saffron/internal/proxyconfig"
	"strings"
	"time"
)

type Part struct {
	Name        string `json:"name"`
	FileName    string `json:"fileName,omitempty"`
	ContentType string `json:"contentType,omitempty"`
	Text        string `json:"text,omitempty"`
	Base64      string `json:"base64,omitempty"`
}
type Request struct {
	PluginID     string              `json:"pluginId"`
	URL          string              `json:"url"`
	Method       string              `json:"method"`
	Headers      map[string]string   `json:"headers,omitempty"`
	BodyText     string              `json:"bodyText,omitempty"`
	BodyBase64   string              `json:"bodyBase64,omitempty"`
	Multipart    []Part              `json:"multipart,omitempty"`
	TimeoutMs    int                 `json:"timeoutMs,omitempty"`
	ResponseType string              `json:"responseType,omitempty"`
	Proxy        *proxyconfig.Config `json:"proxy,omitempty"`
}
type Response struct {
	Status  int               `json:"status"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
}
type Service struct{ transport http.RoundTripper }
type Binding struct{ s *Service }

type SettingsReader interface {
	Get(scope, key string) (json.RawMessage, bool, error)
}

type proxyContextKey struct{}

func New(transport http.RoundTripper) *Service {
	if transport == nil {
		transport = http.DefaultTransport
	}
	return &Service{transport}
}
func NewBinding(s *Service) *Binding { return &Binding{s} }

func NewProxyTransport(settings SettingsReader, base *http.Transport) *http.Transport {
	useInherited := base == nil
	if base == nil {
		base = http.DefaultTransport.(*http.Transport)
	}
	t := base.Clone()
	fallback := t.Proxy
	if useInherited || fallback == nil {
		fallback = inheritedProxy
	}
	t.Proxy = func(req *http.Request) (*url.URL, error) {
		var explicit *proxyconfig.Config
		if v, ok := req.Context().Value(proxyContextKey{}).(*proxyconfig.Config); ok {
			explicit = v
		}
		var global *proxyconfig.Config
		if settings != nil {
			raw, ok, e := settings.Get("core", proxyconfig.SettingKey)
			if e == nil && ok {
				if c, e := proxyconfig.ParseJSON(raw); e == nil {
					global = &c
				}
			}
		}
		proxy, decided, e := proxyconfig.Choose(req.URL, explicit, global)
		if e != nil || decided {
			return proxy, e
		}
		return fallback(req)
	}
	return t
}

const limit = 50 * 1024 * 1024

func invalid(m string) error { return apperr.New(apperr.Invalid, m) }
func body(text, b64 string) ([]byte, error) {
	if text != "" && b64 != "" {
		return nil, invalid("body fields are mutually exclusive")
	}
	if len(text) > limit || len(b64) > base64.StdEncoding.EncodedLen(limit) {
		return nil, apperr.Limit(50)
	}
	if b64 != "" {
		b, e := base64.StdEncoding.DecodeString(b64)
		if e != nil {
			return nil, invalid("invalid base64")
		}
		if len(b) > limit {
			return nil, apperr.Limit(50)
		}
		return b, nil
	}
	return []byte(text), nil
}
func (b *Binding) Fetch(r Request) (Response, error) {
	var out Response
	u, e := url.Parse(r.URL)
	if e != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return out, invalid("invalid HTTP URL")
	}
	if r.ResponseType != "" && r.ResponseType != "text" && r.ResponseType != "base64" {
		return out, invalid("invalid response type")
	}
	ms := r.TimeoutMs
	if ms == 0 {
		ms = 30000
	}
	if ms < 0 || ms > 120000 {
		return out, invalid("invalid timeout")
	}
	data, e := body(r.BodyText, r.BodyBase64)
	if e != nil {
		return out, e
	}
	ctype := ""
	if len(r.Multipart) > 0 {
		if len(data) > 0 {
			return out, invalid("multipart and body are mutually exclusive")
		}
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		for _, p := range r.Multipart {
			v, e := body(p.Text, p.Base64)
			if e != nil {
				return out, e
			}
			if len(v)+buf.Len() > limit {
				return out, apperr.Limit(50)
			}
			if p.Name == "" {
				return out, invalid("empty multipart name")
			}
			h := textproto.MIMEHeader{}
			esc := func(s string) string { return strings.NewReplacer("\\", "\\\\", "\"", "\\\"").Replace(s) }
			disp := `form-data; name="` + esc(p.Name) + `"`
			if p.FileName != "" {
				disp += `; filename="` + esc(p.FileName) + `"`
			}
			h.Set("Content-Disposition", disp)
			if p.ContentType != "" {
				h.Set("Content-Type", p.ContentType)
			}
			part, e := w.CreatePart(h)
			if e != nil {
				return out, invalid("invalid multipart")
			}
			if _, e = part.Write(v); e != nil {
				return out, e
			}
		}
		w.Close()
		data = buf.Bytes()
		ctype = w.FormDataContentType()
	}
	if len(data) > limit {
		return out, apperr.Limit(50)
	}
	method := r.Method
	if method == "" {
		method = "GET"
	}
	if r.Proxy != nil {
		if e := proxyconfig.Validate(*r.Proxy); e != nil {
			return out, e
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(ms)*time.Millisecond)
	defer cancel()
	ctx = context.WithValue(ctx, proxyContextKey{}, r.Proxy)
	req, e := http.NewRequestWithContext(ctx, method, r.URL, bytes.NewReader(data))
	if e != nil {
		return out, invalid("invalid HTTP request")
	}
	for k, v := range r.Headers {
		req.Header.Set(k, v)
	}
	if ctype != "" {
		req.Header.Set("Content-Type", ctype)
	}
	client := http.Client{Transport: b.s.transport, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 10 {
			return fmt.Errorf("redirect limit exceeded")
		}
		if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
			return fmt.Errorf("unsupported redirect scheme")
		}
		return nil
	}}
	start := time.Now()
	res, e := client.Do(req)
	if e != nil {
		code := apperr.Network
		if errors.Is(e, context.DeadlineExceeded) {
			code = apperr.Timeout
		}
		// Neither net/http's wrapping text nor nested parser errors are safe:
		// malformed redirect Locations can embed credentials outside url.Error.URL.
		// Keep the safe request endpoint and a classified, fixed diagnostic only.
		safe := &url.URL{Scheme: u.Scheme, Host: u.Host, Path: u.Path}
		failure := apperr.New(code, "HTTP request failed")
		failure.Detail = safe.String() + ": request could not be completed"
		return out, failure
	}
	defer res.Body.Close()
	v, e := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if e != nil {
		code := apperr.Network
		if errors.Is(e, context.DeadlineExceeded) {
			code = apperr.Timeout
		}
		return out, apperr.New(code, "response read failed")
	}
	if len(v) > limit {
		return out, apperr.Limit(50)
	}
	out.Status = res.StatusCode
	out.Headers = map[string]string{}
	for k, v := range res.Header {
		out.Headers[strings.ToLower(k)] = strings.Join(v, ", ")
	}
	out.Body = string(v)
	if r.ResponseType == "base64" {
		out.Body = base64.StdEncoding.EncodeToString(v)
	}
	slog.Info("plugin HTTP request", "plugin", r.PluginID, "method", method, "host", u.Hostname(), "status", res.StatusCode, "duration", time.Since(start))
	return out, nil
}
