package settings

import (
	"encoding/json"
	"net/url"
	"strings"

	"saffron/internal/apperr"
)

const UpdateSourceSettingKey = "update.source"

const (
	UpdateChannelStable  = "stable"
	UpdateChannelNightly = "nightly"
	UpdateSourceDefault  = "default"
	UpdateSourceCustom   = "custom"

	StableUpdateManifestURL  = "https://github.com/saffron-project/saffron/releases/download/stable/update.json"
	NightlyUpdateManifestURL = "https://github.com/saffron-project/saffron/releases/download/nightly/update.json"
)

type UpdateSource struct {
	Channel string `json:"channel"`
	Mode    string `json:"mode"`
	URL     string `json:"url,omitempty"`
}

func invalidUpdateSource() error {
	return apperr.New(apperr.Invalid, "invalid update source configuration")
}

func ParseUpdateSourceJSON(raw json.RawMessage) (UpdateSource, error) {
	var c UpdateSource
	if json.Unmarshal(raw, &c) != nil {
		return c, invalidUpdateSource()
	}
	return c, ValidateUpdateSource(c)
}

func ValidateUpdateSource(c UpdateSource) error {
	switch c.Channel {
	case UpdateChannelStable, UpdateChannelNightly:
	default:
		return invalidUpdateSource()
	}
	switch c.Mode {
	case UpdateSourceDefault, UpdateSourceCustom:
	default:
		return invalidUpdateSource()
	}
	if c.Mode == UpdateSourceCustom && strings.TrimSpace(c.URL) == "" {
		return invalidUpdateSource()
	}
	if c.URL != "" {
		return validateUpdateManifestURL(c.URL)
	}
	return nil
}

func validateUpdateManifestURL(raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed != raw || strings.ContainsAny(trimmed, " \t\r\n") {
		return invalidUpdateSource()
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.Host == "" || u.User != nil || u.Fragment != "" {
		return invalidUpdateSource()
	}
	switch u.Scheme {
	case "http", "https":
		return nil
	default:
		return invalidUpdateSource()
	}
}

func UpdateManifestURL(c UpdateSource) string {
	if c.Mode == UpdateSourceCustom {
		return strings.TrimSpace(c.URL)
	}
	if c.Channel == UpdateChannelNightly {
		return NightlyUpdateManifestURL
	}
	return StableUpdateManifestURL
}
