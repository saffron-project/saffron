//go:build !windows

package netproxy

import (
	"net/http"
	"net/url"
)

func systemProxy(req *http.Request) (*url.URL, error) {
	return http.ProxyFromEnvironment(req)
}
