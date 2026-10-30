package mobile

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types/events"
)

// WhatsApp's side of the platform policy (C130): which of whatsmeow's events
// count as the source speaking, how a temporary ban stops the account, and
// which send errors are rate limits.

// isRateLimited reports whether a WhatsApp error is a rate limit: an info
// query WhatsApp refused with 429 (whatsmeow.ErrIQRateOverLimit), or a message
// acknowledgement that came back with code 429 (whatsmeow reports that code
// only in the error text).
func isRateLimited(err error) bool {
	return errors.Is(err, whatsmeow.ErrIQRateOverLimit) ||
		(errors.Is(err, whatsmeow.ErrServerReturnedError) && strings.HasSuffix(err.Error(), " 429"))
}

// isSourceBookkeeping reports events that show only the connection to
// WhatsApp's servers or the server finishing a sync it started. They arrive
// whether or not the account's phone is online, so they are not data. A
// KeepAlive ping, for one, proves the socket and nothing else.
func isSourceBookkeeping(raw any) bool {
	switch raw.(type) {
	case *events.Connected, *events.Disconnected, *events.KeepAliveTimeout, *events.KeepAliveRestored,
		*events.StreamError, *events.StreamReplaced, *events.ConnectFailure, *events.ClientOutdated,
		*events.CATRefreshError, *events.LoggedOut, *events.ManualLoginReconnect,
		*events.OfflineSyncPreview, *events.OfflineSyncCompleted,
		*events.AppStateSyncComplete, *events.AppStateSyncError,
		*events.QR, *events.PairSuccess, *events.PairError, *events.QRScannedWithoutMultidevice:
		return true
	}
	return false
}

// observeWhatsApp applies one whatsmeow event of an account to the policy. A
// temporary ban restricts the account and calls stop, which ends its
// connection; whatsmeow does not reconnect after a ban, and nothing here
// pairs the account again.
func (policy *accountPolicy) observeWhatsApp(accountID string, raw any, stop func()) {
	switch event := raw.(type) {
	case *events.TemporaryBan:
		var until time.Time
		if event.Expire > 0 {
			until = policy.clock.Now().Add(event.Expire)
		}
		policy.restrict(accountID, fmt.Sprintf("temporary_ban_%d", int(event.Code)), until)
		stop()
	case *events.Connected:
		policy.connected(accountID)
	default:
		if !isSourceBookkeeping(raw) {
			policy.sourceData(accountID)
		}
	}
}

// watchPolicy has the policy hear this capture's events. The handler is
// removed with the capture's other handlers when the login loads again.
func (source *nativeWhatsAppConnector) watchPolicy(capture *whatsAppCapture) {
	if source.policy == nil {
		return
	}
	policy, accountID, inner := source.policy, capture.accountID, capture.inner
	var seen time.Time
	if source.lastDataAt != nil {
		seen = source.lastDataAt(accountID)
	}
	policy.linked(accountID, seen)
	capture.policyHandlerID = inner.AddEventHandlerWithSuccessStatus(func(raw any) bool {
		// The runtime's copy of a send says nothing of the primary phone.
		if _, own := source.ownEchoes.Load(raw); own {
			return true
		}
		// Disconnect outside the handler: it waits for the socket to close.
		policy.observeWhatsApp(accountID, raw, func() { go inner.Disconnect() })
		return true
	})
}
