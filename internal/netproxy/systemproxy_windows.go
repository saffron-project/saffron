//go:build windows

package netproxy

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sync"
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

	errorWinHTTPTimeout               windows.Errno = 12002
	errorWinHTTPUnrecognizedScheme    windows.Errno = 12006
	errorWinHTTPLoginFailure          windows.Errno = 12015
	errorWinHTTPOperationCancelled    windows.Errno = 12017
	errorWinHTTPBadAutoProxyScript    windows.Errno = 12166
	errorWinHTTPUnableToDownloadPAC   windows.Errno = 12167
	errorWinHTTPAutoProxyServiceError windows.Errno = 12178
	errorWinHTTPAutodetectionFailed   windows.Errno = 12180
)

var (
	winHTTP                     = windows.NewLazySystemDLL("winhttp.dll")
	procWinHTTPOpen             = winHTTP.NewProc("WinHttpOpen")
	procWinHTTPSetTimeouts      = winHTTP.NewProc("WinHttpSetTimeouts")
	procWinHTTPGetIEProxyConfig = winHTTP.NewProc("WinHttpGetIEProxyConfigForCurrentUser")
	procWinHTTPGetProxyForURL   = winHTTP.NewProc("WinHttpGetProxyForUrl")
	procGlobalFree              = windows.NewLazySystemDLL("kernel32.dll").NewProc("GlobalFree")

	winHTTPSessionState struct {
		once   sync.Once
		handle uintptr
		err    error
	}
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
		return nil, fmt.Errorf("read Windows proxy settings: %w", err)
	}
	if config.autoDetect || config.autoConfigURL != "" {
		proxy, resolved, err := resolveWindowsAutoProxy(req.URL, config)
		if err != nil {
			return nil, err
		}
		if resolved {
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
			return windowsSystemProxyConfig{autoDetect: true}, nil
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

func windowsAutoProxySession() (uintptr, error) {
	winHTTPSessionState.once.Do(func() {
		agent, err := windows.UTF16PtrFromString("Saffron")
		if err != nil {
			winHTTPSessionState.err = err
			return
		}
		session, _, callErr := procWinHTTPOpen.Call(
			uintptr(unsafe.Pointer(agent)),
			winHTTPAccessTypeNoProxy,
			0,
			0,
			0,
		)
		if session == 0 {
			if callErr == nil {
				winHTTPSessionState.err = errors.New("WinHttpOpen failed")
			} else {
				winHTTPSessionState.err = fmt.Errorf("WinHttpOpen failed: %w", callErr)
			}
			return
		}
		_, _, _ = procWinHTTPSetTimeouts.Call(session, 5000, 5000, 5000, 5000)
		winHTTPSessionState.handle = session
	})
	return winHTTPSessionState.handle, winHTTPSessionState.err
}

func resolveWindowsAutoProxy(target *url.URL, config windowsSystemProxyConfig) (*url.URL, bool, error) {
	session, err := windowsAutoProxySession()
	if err != nil {
		return nil, false, fmt.Errorf("open Windows proxy resolver: %w", err)
	}

	cleanTarget := *target
	cleanTarget.User = nil
	cleanTarget.Fragment = ""
	targetText, err := windows.UTF16PtrFromString(cleanTarget.String())
	if err != nil {
		return nil, false, err
	}

	if config.autoDetect {
		options := winHTTPAutoProxyOptions{
			flags:           winHTTPAutoProxyAutoDetect,
			autoDetectFlags: winHTTPAutoDetectTypeDHCP | winHTTPAutoDetectTypeDNSA,
		}
		proxy, resolved, err := callWinHTTPGetProxyForURL(session, targetText, target, &options)
		if err != nil && !recoverableWindowsAutoProxyError(err) {
			return nil, false, fmt.Errorf("detect Windows proxy: %w", err)
		}
		if err == nil && resolved {
			return proxy, true, nil
		}
	}
	if config.autoConfigURL != "" {
		pacURL, err := windows.UTF16PtrFromString(config.autoConfigURL)
		if err != nil {
			return nil, false, err
		}
		options := winHTTPAutoProxyOptions{
			flags:         winHTTPAutoProxyConfigURL,
			autoConfigURL: pacURL,
		}
		proxy, resolved, err := callWinHTTPGetProxyForURL(session, targetText, target, &options)
		if err != nil && !recoverableWindowsAutoProxyError(err) {
			return nil, false, fmt.Errorf("resolve Windows PAC proxy: %w", err)
		}
		if err == nil && resolved {
			return proxy, true, nil
		}
	}
	return nil, false, nil
}

func callWinHTTPGetProxyForURL(session uintptr, targetText *uint16, target *url.URL, options *winHTTPAutoProxyOptions) (*url.URL, bool, error) {
	proxy, resolved, err := callWinHTTPGetProxyForURLOnce(session, targetText, target, options)
	if errors.Is(err, errorWinHTTPLoginFailure) {
		retry := *options
		retry.autoLogon = 1
		return callWinHTTPGetProxyForURLOnce(session, targetText, target, &retry)
	}
	return proxy, resolved, err
}

func callWinHTTPGetProxyForURLOnce(session uintptr, targetText *uint16, target *url.URL, options *winHTTPAutoProxyOptions) (*url.URL, bool, error) {
	var info winHTTPProxyInfo
	ok, _, callErr := procWinHTTPGetProxyForURL.Call(
		session,
		uintptr(unsafe.Pointer(targetText)),
		uintptr(unsafe.Pointer(options)),
		uintptr(unsafe.Pointer(&info)),
	)
	if ok == 0 {
		if callErr == nil {
			return nil, false, errors.New("WinHttpGetProxyForUrl failed")
		}
		return nil, false, callErr
	}
	defer freeWindowsProxyStrings(info.proxy, info.proxyBypass)
	if info.accessType != winHTTPAccessTypeNamedProxy || info.proxy == nil {
		return nil, true, nil
	}
	bypass := windows.UTF16PtrToString(info.proxyBypass)
	if windowsProxyBypassed(bypass, target) {
		return nil, true, nil
	}
	proxy, err := selectWindowsProxy(windows.UTF16PtrToString(info.proxy), target)
	if err != nil {
		return nil, false, err
	}
	return proxy, true, nil
}

func recoverableWindowsAutoProxyError(err error) bool {
	switch {
	case errors.Is(err, windows.ERROR_SUCCESS),
		errors.Is(err, windows.ERROR_INVALID_PARAMETER),
		errors.Is(err, errorWinHTTPTimeout),
		errors.Is(err, errorWinHTTPUnrecognizedScheme),
		errors.Is(err, errorWinHTTPLoginFailure),
		errors.Is(err, errorWinHTTPOperationCancelled),
		errors.Is(err, errorWinHTTPBadAutoProxyScript),
		errors.Is(err, errorWinHTTPUnableToDownloadPAC),
		errors.Is(err, errorWinHTTPAutoProxyServiceError),
		errors.Is(err, errorWinHTTPAutodetectionFailed):
		return true
	default:
		return false
	}
}

func freeWindowsProxyStrings(values ...*uint16) {
	for _, value := range values {
		if value != nil {
			_, _, _ = procGlobalFree.Call(uintptr(unsafe.Pointer(value)))
		}
	}
}
