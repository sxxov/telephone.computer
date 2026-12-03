package billing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	billingdb "telephone.computer/server/billing/gen"
	"telephone.computer/server/identity/oidc"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
)

// WebhookBytesMax bounds a webhook's body, as v1 did: well above an App Store notification, which carries two signed
// records with their chains, about 16 KiB, and above a Pub/Sub push. The webhooks' routes read it
// (api.Mux.RouteWithBody).
const WebhookBytesMax = 64 << 10

// eventsKept is how long a notification's id is kept to recognise a redelivery: past Apple's retries, over 3 days,
// and Pub/Sub's, 7.
const eventsKept = 30 * 24 * time.Hour

// The paths the stores' webhooks are served at, by POST: the store consoles name them, and PLAY_PUSH_AUDIENCE ends in
// GoogleWebhookPath.
const (
	AppleWebhookPath  = "/webhooks/apple"
	GoogleWebhookPath = "/webhooks/google"
)

// The webhooks' routes, which the stores reach without a session, each with a body (api.Mux.RouteWithBody).
const (
	AppleWebhookRoute  logging.Name = "POST " + AppleWebhookPath
	GoogleWebhookRoute logging.Name = "POST " + GoogleWebhookPath
)

// ServeAppleWebhook serves AppleRoute, an App Store Server Notification v2. It answers 200 once the notification
// is applied, or when it changes nothing here, so Apple sends it no more; 400 for a body that is not one, 413 for one
// over WebhookBytesMax, 401 for one Apple did not sign; and 503 while the App Store is off or control.db cannot take
// it, which Apple sends again later.
func (s *Service) ServeAppleWebhook(w http.ResponseWriter, r *http.Request) {
	const store = apiv1.Store_STORE_APP_STORE
	if s.apple == nil {
		s.answerWebhook(r.Context(), w, store, http.StatusServiceUnavailable, errStoreOff)
		return
	}
	body, status := readBody(r)
	var payload struct {
		SignedPayload string `json:"signedPayload"`
	}
	if status == 0 && (json.Unmarshal(body, &payload) != nil || payload.SignedPayload == "") {
		status = http.StatusBadRequest
	}
	if status != 0 {
		s.answerWebhook(r.Context(), w, store, status, ErrMalformed)
		return
	}
	now := time.Now()
	n, err := s.apple.verifyNotification(payload.SignedPayload, now)
	switch {
	case errors.Is(err, ErrChain) || errors.Is(err, ErrSignature) || errors.Is(err, ErrFuture):
		s.answerWebhook(r.Context(), w, store, http.StatusUnauthorized, err)
	case errors.Is(err, ErrEnvironment):
		// Apple's, from an environment the server does not take
		s.answerWebhook(r.Context(), w, store, http.StatusOK, err)
	case err != nil:
		s.answerWebhook(r.Context(), w, store, http.StatusBadRequest, err)
	case !n.ok:
		s.answerWebhook(r.Context(), w, store, http.StatusOK, nil)
	default:
		status, err := s.applyNotification(r.Context(), n.id, n.fact, now)
		s.answerWebhook(r.Context(), w, store, status, err)
	}
}

// ServeGoogleWebhook serves GoogleRoute, a Pub/Sub push of a Play Real-time Developer Notification. It answers as
// ServeAppleWebhook does, 401 for a push without Pub/Sub's token for the subscription, and 503 too while Google's keys,
// or the Play Developer API that the purchase is read from, are out of reach; Pub/Sub pushes it again later.
func (s *Service) ServeGoogleWebhook(w http.ResponseWriter, r *http.Request) {
	const store = apiv1.Store_STORE_GOOGLE_PLAY
	ctx := r.Context()
	if s.play == nil {
		s.answerWebhook(ctx, w, store, http.StatusServiceUnavailable, errStoreOff)
		return
	}
	now := time.Now()
	if err := s.pushes.Check(ctx, r.Header, now); err != nil {
		status := http.StatusUnauthorized
		if errors.Is(err, oidc.ErrUnavailable) {
			status = http.StatusServiceUnavailable
		}
		s.answerWebhook(ctx, w, store, status, err)
		return
	}
	body, status := readBody(r)
	if status != 0 {
		s.answerWebhook(ctx, w, store, status, ErrMalformed)
		return
	}
	c, err := s.play.parseNotification(body)
	if err != nil || !c.ok {
		s.answerWebhook(ctx, w, store, chooseStatus(err), err)
		return
	}
	var seen bool
	if err := s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		seen, err = billingdb.New(tx).CheckStoreEventSeen(ctx, billingdb.CheckStoreEventSeenParams{Store: store, ID: c.id})
		return err
	}); err != nil || seen {
		s.answerWebhook(ctx, w, store, chooseStatus(err), err) // a redelivery costs no call to Play
		return
	}
	f, found, err := s.fetchPlayCurrent(ctx, c.token, c.override, now)
	switch {
	case errors.Is(err, ErrPending) || err == nil && !found:
		s.answerWebhook(ctx, w, store, http.StatusOK, err) // Play notifies again once there is a subscription to apply
	case err != nil:
		s.answerWebhook(ctx, w, store, http.StatusServiceUnavailable, err)
	default:
		status, err := s.applyNotification(ctx, c.id, f, now)
		s.answerWebhook(ctx, w, store, status, err)
	}
}

// applyNotification records a notification's fact in one transaction at now: its id, then the fact, unless the id was
// recorded before, and drops the ids past eventsKept. A fact of a product the server does not sell changes nothing. It
// returns the status the webhook answers.
func (s *Service) applyNotification(ctx context.Context, id string, f fact, now time.Time) (int, error) {
	var sold bool
	if f.plan, sold = s.findPlan(f); !sold {
		return http.StatusOK, errProduct
	}
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		q := billingdb.New(tx)
		fresh, err := q.RecordStoreEvent(ctx, billingdb.RecordStoreEventParams{
			Store: f.store, ID: id, ReceivedAt: now.UnixMilli(),
		})
		if err != nil || fresh == 0 {
			return err
		}
		if _, _, err := recordFact(ctx, tx, f, now); err != nil {
			return err
		}
		return q.ForgetStoreEvents(ctx, now.Add(-eventsKept).UnixMilli())
	})
	return chooseStatus(err), err
}

// readBody reads a webhook's body, which its route bounds at WebhookBytesMax, and the status that refuses it, or 0: 413
// for one over WebhookBytesMax, 400 for one cut short.
func readBody(r *http.Request) ([]byte, int) {
	body, err := io.ReadAll(r.Body)
	var tooLong *http.MaxBytesError
	switch {
	case errors.As(err, &tooLong):
		return nil, http.StatusRequestEntityTooLarge
	case err != nil:
		return nil, http.StatusBadRequest
	}
	return body, 0
}

// chooseStatus returns the status a webhook answers after err: 200 for none, 400 for a body that is not the store's
// shape, and 503 for any other, control.db's, which the store sends again later.
func chooseStatus(err error) int {
	switch {
	case err == nil:
		return http.StatusOK
	case errors.Is(err, ErrMalformed):
		return http.StatusBadRequest
	}
	return http.StatusServiceUnavailable
}

// answerWebhook answers a webhook of store with status, logging why it was not applied, when err says.
func (s *Service) answerWebhook(ctx context.Context, w http.ResponseWriter, store apiv1.Store, status int, err error) {
	w.WriteHeader(status)
	switch {
	case status == http.StatusServiceUnavailable && !errors.Is(err, errStoreOff) &&
		!errors.Is(err, ErrStoreUnavailable) && !errors.Is(err, oidc.ErrUnavailable):
		s.logger.ErrorContext(ctx, "store notification not recorded",
			logging.Attr.LogStore(store), logging.Attr.LogErr(err))
	case err != nil:
		s.logger.WarnContext(ctx, "store notification not applied",
			logging.Attr.LogStore(store), logging.Attr.LogErr(err))
	}
}
