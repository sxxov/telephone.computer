package mobile

import (
	"context"
	"errors"
	"math"
	"sync"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix/bridgev2"
	"telephone.computer/connector-runtime/localmatrix"
)

type whatsAppCapture struct {
	login                        *bridgev2.UserLogin
	inner                        *whatsmeow.Client
	accountID, ownerID, bridgeID string
	version                      uint64
}

type nativeWhatsAppConnector struct {
	*wa.WhatsAppConnector
	loadMu   sync.Mutex
	mu       sync.RWMutex
	version  uint64
	captures map[string]whatsAppCapture
}

func newNativeWhatsAppConnector() *nativeWhatsAppConnector {
	return &nativeWhatsAppConnector{WhatsAppConnector: &wa.WhatsAppConnector{}, captures: make(map[string]whatsAppCapture)}
}

func (source *nativeWhatsAppConnector) LoadUserLogin(ctx context.Context, login *bridgev2.UserLogin) error {
	source.loadMu.Lock()
	defer source.loadMu.Unlock()
	if login == nil || login.UserLogin == nil {
		return errors.New("invalid source login load")
	}
	accountID, ownerID, bridgeID := string(login.ID), string(login.UserMXID), string(login.BridgeID)
	source.mu.Lock()
	delete(source.captures, accountID)
	if source.version == math.MaxUint64 {
		clear(source.captures)
		source.mu.Unlock()
		return errors.New("source capture generation exhausted")
	}
	source.version++
	version := source.version
	source.mu.Unlock()
	if err := source.WhatsAppConnector.LoadUserLogin(ctx, login); err != nil {
		return err
	}
	client, ok := login.Client.(*wa.WhatsAppClient)
	if !ok {
		return errors.New("unexpected source login client")
	}
	if ownerID != string(localmatrix.OwnerID) || bridgeID != "telephone-whatsapp" {
		return errors.New("foreign source login custody")
	}
	if client.Client == nil {
		return nil
	}
	capture := whatsAppCapture{login: login, inner: client.Client, accountID: accountID, ownerID: ownerID, bridgeID: bridgeID, version: version}
	source.mu.Lock()
	defer source.mu.Unlock()
	if source.version != version {
		return errors.New("source login load superseded")
	}
	source.captures[accountID] = capture
	return nil
}

func (source *nativeWhatsAppConnector) capture(accountID string) (whatsAppCapture, error) {
	source.mu.RLock()
	defer source.mu.RUnlock()
	capture, ok := source.captures[accountID]
	if !ok || !capture.inner.IsLoggedIn() || !capture.inner.IsConnected() {
		return whatsAppCapture{}, errors.New("source unavailable for local preparation")
	}
	return capture, nil
}

// Caller retains mu.RLock through commit. Only these owned fields and safe inner
// predicates are read: upstream login/client pointers and BridgeState are mutable.
func (source *nativeWhatsAppConnector) current(capture whatsAppCapture) bool {
	saved, ok := source.captures[capture.accountID]
	return ok && saved == capture && capture.inner.IsLoggedIn() && capture.inner.IsConnected()
}
