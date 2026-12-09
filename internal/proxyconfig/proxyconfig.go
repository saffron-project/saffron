package proxyconfig

import (
	"encoding/json"
	"net/netip"
	"net/url"
	"saffron/internal/apperr"
	"strconv"
	"strings"
)

const SettingKey = "network.proxy"

const (
	ModeInherit = "inherit"
	ModeDirect  = "direct"
	ModeCustom  = "custom"
)

type Config struct {
	Mode    string `json:"mode"`
	URL     string `json:"url,omitempty"`
	NoProxy string `json:"noProxy,omitempty"`
}

func invalid() error { return apperr.New(apperr.Invalid, "invalid proxy configuration") }

func ParseJSON(raw json.RawMessage) (Config, error) {
	var c Config
	if json.Unmarshal(raw, &c) != nil {
		return c, invalid()
	}
	return c, Validate(c)
}

func Validate(c Config) error {
	switch c.Mode {
	case ModeInherit, ModeDirect, ModeCustom:
	default:
		return invalid()
	}
	if c.Mode == ModeCustom && strings.TrimSpace(c.URL) == "" {
		return invalid()
	}
	if c.URL != "" {
		if _, e := proxyURL(c.URL); e != nil {
			return e
		}
	}
	for _, rule := range strings.Split(c.NoProxy, ",") {
		if e := validBypassRule(strings.TrimSpace(rule)); e != nil {
			return e
		}
	}
	return nil
}

func proxyURL(raw string) (*url.URL, error) {
	u, e := url.Parse(strings.TrimSpace(raw))
	if e != nil || u.Host == "" || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return nil, invalid()
	}
	switch u.Scheme {
	case "http", "https", "socks5", "socks5h":
		return u, nil
	default:
		return nil, invalid()
	}
}

func validBypassRule(rule string) error {
	if rule == "" || rule == "*" {
		return nil
	}
	if strings.ContainsAny(rule, " \t\r\n") || strings.Contains(rule, "://") {
		return invalid()
	}
	host, port, valid := splitRulePort(rule)
	if !valid || host == "" {
		return invalid()
	}
	if port != "" {
		n, e := strconv.Atoi(port)
		if e != nil || n < 0 || n > 65535 {
			return invalid()
		}
	}
	if strings.Contains(host, "/") {
		if _, e := netip.ParsePrefix(host); e != nil {
			return invalid()
		}
		return nil
	}
	if strings.HasPrefix(host, "[") || strings.Contains(host, "]") {
		return invalid()
	}
	if ip, e := netip.ParseAddr(host); e == nil && ip.IsValid() {
		return nil
	}
	for _, r := range strings.TrimPrefix(host, ".") {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '.' || r == '_' {
			continue
		}
		return invalid()
	}
	return nil
}

func splitRulePort(rule string) (host, port string, valid bool) {
	if strings.HasPrefix(rule, "[") {
		end := strings.Index(rule, "]")
		if end < 0 {
			return "", "", false
		}
		host, rest := rule[1:end], rule[end+1:]
		if rest == "" {
			return host, "", true
		}
		if !strings.HasPrefix(rest, ":") || len(rest) == 1 {
			return "", "", false
		}
		return host, rest[1:], true
	}
	if strings.Count(rule, ":") == 1 {
		parts := strings.SplitN(rule, ":", 2)
		if parts[0] == "" || parts[1] == "" {
			return "", "", false
		}
		return parts[0], parts[1], true
	}
	return rule, "", true
}

func targetPort(target *url.URL) string {
	if p := target.Port(); p != "" {
		return p
	}
	if target.Scheme == "https" {
		return "443"
	}
	if target.Scheme == "http" {
		return "80"
	}
	return ""
}

func Bypassed(noProxy string, target *url.URL) bool {
	host := strings.ToLower(target.Hostname())
	port := targetPort(target)
	ip, _ := netip.ParseAddr(host)
	for _, raw := range strings.Split(noProxy, ",") {
		rule := strings.ToLower(strings.TrimSpace(raw))
		if rule == "" {
			continue
		}
		if rule == "*" {
			return true
		}
		ruleHost, rulePort, valid := splitRulePort(rule)
		if !valid {
			continue
		}
		if rulePort != "" && rulePort != port {
			continue
		}
		if ip.IsValid() {
			if strings.Contains(ruleHost, "/") {
				if prefix, e := netip.ParsePrefix(ruleHost); e == nil && prefix.Contains(ip) {
					return true
				}
				continue
			}
			if ruleIP, e := netip.ParseAddr(ruleHost); e == nil && ruleIP == ip {
				return true
			}
			continue
		}
		ruleHost = strings.TrimPrefix(ruleHost, ".")
		if host == ruleHost || strings.HasSuffix(host, "."+ruleHost) {
			return true
		}
	}
	return false
}

func Choose(target *url.URL, configs ...*Config) (*url.URL, bool, error) {
	for _, config := range configs {
		if config == nil {
			continue
		}
		c := *config
		if e := Validate(c); e != nil {
			return nil, false, e
		}
		switch c.Mode {
		case ModeInherit:
			continue
		case ModeDirect:
			return nil, true, nil
		case ModeCustom:
			if Bypassed(c.NoProxy, target) {
				return nil, true, nil
			}
			u, e := proxyURL(c.URL)
			if e != nil {
				return nil, false, e
			}
			return u, true, nil
		}
	}
	return nil, false, nil
}
