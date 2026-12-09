package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"

	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/endpoint"
	"saffron/internal/settings"
)

const updateSourceMetadataKey = "saffron.updateSource"

type updateSourceReader interface {
	Get(scope, key string) (json.RawMessage, bool, error)
}

type dynamicUpdateProvider struct {
	reader updateSourceReader
	client *http.Client
}

func (p *dynamicUpdateProvider) Name() string { return "endpoint" }

func (p *dynamicUpdateProvider) config() (endpoint.Config, string, error) {
	raw, ok, err := p.reader.Get("core", settings.UpdateSourceSettingKey)
	if err != nil {
		return endpoint.Config{}, "", fmt.Errorf("read update source: %w", err)
	}
	if !ok {
		return endpoint.Config{}, "", errors.New("update source setting is missing")
	}
	source, err := settings.ParseUpdateSourceJSON(raw)
	if err != nil {
		return endpoint.Config{}, "", fmt.Errorf("parse update source: %w", err)
	}
	manifestURL := settings.UpdateManifestURL(source)
	config := endpoint.Config{URL: manifestURL, Channel: source.Channel}
	if p.client != nil {
		config.HTTPClient = p.client
	}
	return config, source.Channel + "\x00" + manifestURL, nil
}

func (p *dynamicUpdateProvider) endpoint() (*endpoint.Provider, string, error) {
	config, fingerprint, err := p.config()
	if err != nil {
		return nil, "", err
	}
	provider, err := endpoint.New(config)
	if err != nil {
		return nil, "", err
	}
	return provider, fingerprint, nil
}

func (p *dynamicUpdateProvider) Check(ctx context.Context, req updater.CheckRequest) (*updater.Release, error) {
	provider, fingerprint, err := p.endpoint()
	if err != nil {
		return nil, err
	}
	release, err := provider.Check(ctx, req)
	if release != nil {
		if release.Metadata == nil {
			release.Metadata = map[string]any{}
		}
		release.Metadata[updateSourceMetadataKey] = fingerprint
	}
	return release, err
}

func (p *dynamicUpdateProvider) Download(ctx context.Context, release *updater.Release, dst io.Writer, onProgress func(int64, int64)) error {
	provider, fingerprint, err := p.endpoint()
	if err != nil {
		return err
	}
	checked, _ := release.Metadata[updateSourceMetadataKey].(string)
	if checked == "" || checked != fingerprint {
		return errors.New("update source changed; check for updates again")
	}
	return provider.Download(ctx, release, dst, onProgress)
}
