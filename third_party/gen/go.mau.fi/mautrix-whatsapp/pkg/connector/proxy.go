package connector

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"

	"github.com/rs/zerolog"
	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix"
)

// TODO move proxy stuff to mautrix-go

type respGetProxy struct {
	ProxyURL string `json:"proxy_url"`
}

func (wa *WhatsAppConnector) getProxy(reason string) (string, error) {
	if wa.Config.GetProxyURL == "" {
		return wa.Config.Proxy, nil
	}
	parsed, err := url.Parse(wa.Config.GetProxyURL)
	if err != nil {
		return "", fmt.Errorf("failed to parse address: %w", err)
	}
	q := parsed.Query()
	q.Set("reason", reason)
	parsed.RawQuery = q.Encode()
	req, err := http.NewRequest(http.MethodGet, parsed.String(), nil)
	if err != nil {
		return "", fmt.Errorf("failed to prepare request: %w", err)
	}
	req.Header.Set("User-Agent", mautrix.DefaultUserAgent)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to send request: %w", err)
	} else if resp.StatusCode >= 300 || resp.StatusCode < 200 {
		return "", fmt.Errorf("unexpected status code %d", resp.StatusCode)
	}
	var respData respGetProxy
	err = json.NewDecoder(resp.Body).Decode(&respData)
	if err != nil {
		return "", fmt.Errorf("failed to decode response: %w", err)
	}
	return respData.ProxyURL, nil
}

func (wa *WhatsAppConnector) updateProxy(ctx context.Context, client *whatsmeow.Client, isLogin bool) error {
	var proxy string
	if !wa.Config.ProxyOnlyLogin || isLogin {
		reason := "connect"
		if isLogin {
			reason = "login"
		}
		var err error
		proxy, err = wa.getProxy(reason)
		if err != nil {
			return fmt.Errorf("failed to get proxy address: %w", err)
		}
	}
	settings := wa.Bridge.GetHTTPClientSettings().WithGlobalTimeout(0)
	if settings.HTTPProxy == nil {
		settings.HTTPProxy = http.ProxyFromEnvironment
	}
	proxySettings := settings
	if proxy != "" {
		var err error
		proxySettings, err = settings.WithProxy(proxy)
		if err != nil {
			return fmt.Errorf("failed to set proxy address: %w", err)
		}
	}
	client.SetPreLoginHTTPClient(proxySettings.Compile())
	if wa.Config.ProxyOnlyLogin {
		proxySettings = settings
	}
	client.SetWebsocketHTTPClient(proxySettings.Compile())
	client.SetMediaHTTPClient(proxySettings.WithResponseHeaderTimeout(0).Compile())
	if proxy != "" {
		zerolog.Ctx(ctx).Debug().Msg("Enabled proxy")
	}
	return nil
}
