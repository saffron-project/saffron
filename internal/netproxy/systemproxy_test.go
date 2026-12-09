package netproxy

import (
	"net/url"
	"testing"
)

func mustURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func TestWindowsStaticProxySelection(t *testing.T) {
	httpTarget := mustURL(t, "http://www.example.com/path")
	httpsTarget := mustURL(t, "https://www.example.com/path")

	proxy, err := windowsStaticProxy("proxy.example:8080", "", httpTarget)
	if err != nil || proxy.String() != "http://proxy.example:8080" {
		t.Fatal(proxy, err)
	}

	list := "http=wp-http:8080;https=wp-secure:8443;socks=wp-socks:1080"
	proxy, err = windowsStaticProxy(list, "", httpTarget)
	if err != nil || proxy.String() != "http://wp-http:8080" {
		t.Fatal(proxy, err)
	}
	proxy, err = windowsStaticProxy(list, "", httpsTarget)
	if err != nil || proxy.String() != "http://wp-secure:8443" {
		t.Fatal(proxy, err)
	}

	proxy, err = windowsStaticProxy("socks=wp-socks", "", httpsTarget)
	if err != nil || proxy.String() != "socks5h://wp-socks:1080" {
		t.Fatal(proxy, err)
	}
	proxy, err = windowsStaticProxy("all=proxy.example:8080", "", httpsTarget)
	if err != nil || proxy.String() != "http://proxy.example:8080" {
		t.Fatal(proxy, err)
	}
}

func TestWindowsProxyBypass(t *testing.T) {
	target := mustURL(t, "http://www.example.com:8080/")
	if !windowsProxyBypassed("*.example.com", target) {
		t.Fatal("wildcard bypass did not match")
	}
	if !windowsProxyBypassed("www.example.com:8080", target) {
		t.Fatal("port bypass did not match")
	}
	if windowsProxyBypassed("www.example.com:443", target) {
		t.Fatal("port bypass matched the wrong port")
	}
	if !windowsProxyBypassed("<local>", mustURL(t, "http://intranet/")) {
		t.Fatal("local hostname was not bypassed")
	}
	if windowsProxyBypassed("<-loopback>;<local>", mustURL(t, "http://127.0.0.1/")) {
		t.Fatal("IP address was bypassed as a local hostname")
	}
	if windowsProxyBypassed("example.com", target) {
		t.Fatal("bare domain bypass matched a subdomain")
	}
	if !windowsProxyBypassed("example.com", mustURL(t, "http://example.com/")) {
		t.Fatal("bare domain bypass did not match the exact host")
	}
	if !windowsProxyBypassed("http://www.example.com", target) {
		t.Fatal("scheme-specific bypass did not match")
	}
	if windowsProxyBypassed("https://www.example.com", target) {
		t.Fatal("scheme-specific bypass matched the wrong scheme")
	}
	if !windowsProxyBypassed("", mustURL(t, "http://127.0.0.1/")) {
		t.Fatal("loopback was not bypassed by default")
	}
	if !windowsProxyBypassed("", mustURL(t, "http://loopback/")) {
		t.Fatal("loopback hostname was not bypassed by default")
	}
	if windowsProxyBypassed("<-loopback>", mustURL(t, "http://127.0.0.1/")) {
		t.Fatal("loopback opt-out did not allow proxying")
	}
}

func TestWindowsWildcardMatch(t *testing.T) {
	for _, tc := range []struct {
		pattern string
		value   string
		want    bool
	}{
		{"192.*", "192.168.1.2", true},
		{"www.?xample.com", "www.example.com", true},
		{"*.example.com", "www.example.com", true},
		{"*.example.com", "example.com", false},
		{"proxy.*.example.com", "proxy.uk.example.com", true},
		{"proxy.*.example.com", "proxy.example.com", false},
	} {
		if got := windowsWildcardMatch(tc.pattern, tc.value); got != tc.want {
			t.Errorf("windowsWildcardMatch(%q, %q) = %v, want %v", tc.pattern, tc.value, got, tc.want)
		}
	}
}
