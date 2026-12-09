package netproxy

import (
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strings"
)

func inheritedProxy(req *http.Request) (*url.URL, error) {
	if environmentProxyConfigured(req.URL.Scheme) {
		return http.ProxyFromEnvironment(req)
	}
	return systemProxy(req)
}

func environmentProxyConfigured(scheme string) bool {
	keys := []string{}
	switch strings.ToLower(scheme) {
	case "http":
		keys = []string{"HTTP_PROXY", "http_proxy"}
	case "https":
		keys = []string{"HTTPS_PROXY", "https_proxy"}
	}
	for _, key := range keys {
		if os.Getenv(key) != "" {
			return true
		}
	}
	return false
}

type windowsProxyEndpoint struct {
	scheme  string
	address string
}

func parseWindowsProxyList(raw string) []windowsProxyEndpoint {
	fields := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ';' || r == ' ' || r == '\t' || r == '\r' || r == '\n'
	})
	out := make([]windowsProxyEndpoint, 0, len(fields))
	for _, field := range fields {
		if strings.EqualFold(field, "DIRECT") {
			continue
		}
		scheme := ""
		address := field
		if i := strings.Index(field, "="); i >= 0 {
			scheme = strings.ToLower(strings.TrimSpace(field[:i]))
			address = strings.TrimSpace(field[i+1:])
			if scheme == "secure" {
				scheme = "https"
			}
			if scheme == "all" {
				scheme = ""
			}
		}
		if address != "" {
			out = append(out, windowsProxyEndpoint{scheme: scheme, address: address})
		}
	}
	return out
}

func windowsProxyURL(raw string, socks bool) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	if !strings.Contains(raw, "://") {
		scheme := "http"
		if socks {
			scheme = "socks5h"
		}
		raw = scheme + "://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return nil, errInvalidWindowsProxy
	}
	switch u.Scheme {
	case "http", "https":
		return u, nil
	case "socks", "socks5", "socks5h":
		if u.Scheme == "socks" {
			u.Scheme = "socks5h"
		}
		if u.Port() == "" {
			u.Host = net.JoinHostPort(u.Hostname(), "1080")
		}
		return u, nil
	default:
		return nil, errInvalidWindowsProxy
	}
}

var errInvalidWindowsProxy = errors.New("invalid Windows proxy endpoint")

func selectWindowsProxy(raw string, target *url.URL) (*url.URL, error) {
	entries := parseWindowsProxyList(raw)
	if len(entries) == 0 {
		return nil, nil
	}
	want := strings.ToLower(target.Scheme)
	for _, entry := range entries {
		if entry.scheme == want {
			return windowsProxyURL(entry.address, false)
		}
	}
	for _, entry := range entries {
		if entry.scheme == "" {
			return windowsProxyURL(entry.address, false)
		}
	}
	for _, entry := range entries {
		if entry.scheme == "socks" {
			return windowsProxyURL(entry.address, true)
		}
	}
	return nil, nil
}

func windowsStaticProxy(raw, bypass string, target *url.URL) (*url.URL, error) {
	if windowsProxyBypassed(bypass, target) {
		return nil, nil
	}
	return selectWindowsProxy(raw, target)
}

func windowsProxyBypassed(raw string, target *url.URL) bool {
	host := strings.ToLower(strings.TrimSuffix(target.Hostname(), "."))
	if host == "" {
		return false
	}
	loopbackThroughProxy := false
	for _, rule := range strings.FieldsFunc(raw, func(r rune) bool { return r == ';' || r == ',' || r == ' ' || r == '\t' || r == '\r' || r == '\n' }) {
		if strings.EqualFold(strings.TrimSpace(rule), "<-loopback>") {
			loopbackThroughProxy = true
			break
		}
	}
	if !loopbackThroughProxy {
		if host == "localhost" || host == "loopback" {
			return true
		}
		if ip, err := netip.ParseAddr(host); err == nil && ip.IsLoopback() {
			return true
		}
	}
	for _, rule := range strings.FieldsFunc(raw, func(r rune) bool { return r == ';' || r == ',' || r == ' ' || r == '\t' || r == '\r' || r == '\n' }) {
		rule = strings.ToLower(strings.TrimSpace(rule))
		if rule == "" || rule == "<-loopback>" {
			continue
		}
		if rule == "<local>" {
			if _, err := netip.ParseAddr(host); err != nil && !strings.Contains(host, ".") {
				return true
			}
			continue
		}
		if scheme, rest, ok := strings.Cut(rule, "://"); ok {
			if scheme != strings.ToLower(target.Scheme) {
				continue
			}
			rule = rest
		}
		if ruleHost, rulePort, ok := splitWindowsBypassPort(rule); ok {
			if rulePort != "" && rulePort != windowsTargetPort(target) {
				continue
			}
			rule = ruleHost
		}
		if strings.ContainsAny(rule, "*?") {
			if windowsWildcardMatch(rule, host) {
				return true
			}
			continue
		}
		rule = strings.TrimSuffix(rule, ".")
		if host == rule {
			return true
		}
	}
	return false
}

func splitWindowsBypassPort(rule string) (host, port string, ok bool) {
	if strings.HasPrefix(rule, "[") {
		end := strings.Index(rule, "]")
		if end < 0 {
			return rule, "", false
		}
		host, rest := rule[1:end], rule[end+1:]
		if rest == "" {
			return host, "", true
		}
		if strings.HasPrefix(rest, ":") && len(rest) > 1 {
			return host, rest[1:], true
		}
		return rule, "", false
	}
	if strings.Count(rule, ":") == 1 {
		parts := strings.SplitN(rule, ":", 2)
		if parts[0] != "" && parts[1] != "" {
			return parts[0], parts[1], true
		}
	}
	return rule, "", true
}

func windowsTargetPort(target *url.URL) string {
	if port := target.Port(); port != "" {
		return port
	}
	switch strings.ToLower(target.Scheme) {
	case "http":
		return "80"
	case "https":
		return "443"
	default:
		return ""
	}
}

func windowsWildcardMatch(pattern, value string) bool {
	var expression strings.Builder
	expression.WriteString("^")
	for _, r := range pattern {
		switch r {
		case '*':
			expression.WriteString(".*")
		case '?':
			expression.WriteString(".")
		default:
			expression.WriteString(regexp.QuoteMeta(string(r)))
		}
	}
	expression.WriteString("$")
	matched, err := regexp.MatchString(expression.String(), value)
	return err == nil && matched
}
