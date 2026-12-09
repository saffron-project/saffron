//go:build windows

package netproxy

import (
	"errors"
	"net/http"
	"net/url"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	winHTTPAccessTypeNoProxy    = 1
	winHTTPAccessTypeNamedProxy = 3

	winHTTPAutoDetectTypeDHCP  = 0x00000001
	winHTTPAutoDetectTypeDNSA  = 0x00000002
	winHTTPAutoProxyAutoDetect = 0x00000001
	winHTTPAutoProxyConfigURL  = 0x00000002
)

var (
	winHTTP                     = windows.NewLazySystemDLL("winhttp.dll")
	procWinHTTPOpen             = winHTTP.NewProc("WinHttpOpen")
	procWinHTTPCloseHandle      = winHTTP.NewProc("WinHttpCloseHandle")
	procWinHTTPSetTimeouts      = winHTTP.NewProc("WinHttpSetTimeouts")
	procWinHTTPGetIEProxyConfig = winHTTP.NewProc("WinHttpGetIEProxyConfigForCurrentUser")
	procWinHTTPGetProxyForURL   = winHTTP.NewProc("WinHttpGetProxyForUrl")
	procGlobalFree              = windows.NewLazySystemDLL("kernel32.dll").NewProc("GlobalFree")
)

type winHTTPCurrentUserIEProxyConfig struct {
	autoDetect    int32
	autoConfigURL *uint16
	proxy         *uint16
	proxyBypass   *uint16
}

type winHTTPAutoProxyOptions struct {
	flags           uint32
	autoDetectFlags uint32
	autoConfigURL   *uint16
	reserved        unsafe.Pointer
	reservedFlags   uint32
	autoLogon       int32
}

type winHTTPProxyInfo struct {
	accessType  uint32
	proxy       *uint16
	proxyBypass *uint16
}

type windowsSystemProxyConfig struct {
	autoDetect    bool
	autoConfigURL string
	proxy         string
	proxyBypass   string
}

func systemProxy(req *http.Request) (*url.URL, error) {
	config, err := readWindowsSystemProxyConfig()
	if err != nil {
		return nil, nil
	}
	if config.autoDetect || config.autoConfigURL != "" {
		if proxy, resolved := resolveWindowsAutoProxy(req.URL, config); resolved {
			return proxy, nil
		}
	}
	if config.proxy != "" {
		return windowsStaticProxy(config.proxy, config.proxyBypass, req.URL)
	}
	return nil, nil
}

func readWindowsSystemProxyConfig() (windowsSystemProxyConfig, error) {
	var native winHTTPCurrentUserIEProxyConfig
	ok, _, callErr := procWinHTTPGetIEProxyConfig.Call(uintptr(unsafe.Pointer(&native)))
	if ok == 0 {
		if errors.Is(callErr, windows.ERROR_FILE_NOT_FOUND) {
			return windowsSystemProxyConfig{}, nil
		}
		return windowsSystemProxyConfig{}, callErr
	}
	defer freeWindowsProxyStrings(native.autoConfigURL, native.proxy, native.proxyBypass)
	return windowsSystemProxyConfig{
		autoDetect:    native.autoDetect != 0,
		autoConfigURL: windows.UTF16PtrToString(native.autoConfigURL),
		proxy:         windows.UTF16PtrToString(native.proxy),
		proxyBypass:   windows.UTF16PtrToString(native.proxyBypass),
	}, nil
}

func resolveWindowsAutoProxy(target *url.URL, config windowsSystemProxyConfig) (*url.URL, bool) {
	agent, err := windows.UTF16PtrFromString("Saffron")
	if err != nil {
		return nil, false
	}
	session, _, _ := procWinHTTPOpen.Call(
		uintptr(unsafe.Pointer(agent)),
		winHTTPAccessTypeNoProxy,
		0,
		0,
		0,
	)
	if session == 0 {
		return nil, false
	}
	defer procWinHTTPCloseHandle.Call(session)
	_, _, _ = procWinHTTPSetTimeouts.Call(session, 5000, 5000, 5000, 5000)

	cleanTarget := *target
	cleanTarget.User = nil
	cleanTarget.Fragment = ""
	targetText, err := windows.UTF16PtrFromString(cleanTarget.String())
	if err != nil {
		return nil, false
	}

	if config.autoDetect {
		options := winHTTPAutoProxyOptions{
			flags:           winHTTPAutoProxyAutoDetect,
			autoDetectFlags: winHTTPAutoDetectTypeDHCP | winHTTPAutoDetectTypeDNSA,
			autoLogon:       1,
		}
		if proxy, resolved := callWinHTTPGetProxyForURL(session, targetText, target, &options); resolved {
			return proxy, true
		}
	}
	if config.autoConfigURL != "" {
		pacURL, err := windows.UTF16PtrFromString(config.autoConfigURL)
		if err != nil {
			return nil, false
		}
		options := winHTTPAutoProxyOptions{
			flags:         winHTTPAutoProxyConfigURL,
			autoConfigURL: pacURL,
			autoLogon:     1,
		}
		if proxy, resolved := callWinHTTPGetProxyForURL(session, targetText, target, &options); resolved {
			return proxy, true
		}
	}
	return nil, false
}

func callWinHTTPGetProxyForURL(session uintptr, targetText *uint16, target *url.URL, options *winHTTPAutoProxyOptions) (*url.URL, bool) {
	var info winHTTPProxyInfo
	ok, _, _ := procWinHTTPGetProxyForURL.Call(
		session,
		uintptr(unsafe.Pointer(targetText)),
		uintptr(unsafe.Pointer(options)),
		uintptr(unsafe.Pointer(&info)),
	)
	if ok == 0 {
		return nil, false
	}
	defer freeWindowsProxyStrings(info.proxy, info.proxyBypass)
	if info.accessType != winHTTPAccessTypeNamedProxy || info.proxy == nil {
		return nil, true
	}
	proxy, err := selectWindowsProxy(windows.UTF16PtrToString(info.proxy), target)
	if err != nil {
		return nil, true
	}
	return proxy, true
}

func freeWindowsProxyStrings(values ...*uint16) {
	for _, value := range values {
		if value != nil {
			_, _, _ = procGlobalFree.Call(uintptr(unsafe.Pointer(value)))
		}
	}
}
