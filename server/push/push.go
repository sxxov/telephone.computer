// Package push tells devices about changes (RFC §7.7, §7.8) through the push gateways the server rings them by.
package push

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"time"

	"google.golang.org/protobuf/proto"

	serverv1 "telephone.computer/server/gen/server/v1"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
)

// Pace is the least time between two doorbells to one device for the server's changes (RFC §7.8). A linked account's
// are never paced: its pushes fold only into a doorbell not yet claimed.
const Pace = 10 * time.Second

// The collapse keys of a device's doorbells: collapseServer for the server's own, collapseLinked and its reference for
// a linked account's, and CollapseChallenge for a challenge (server/identity). A reference never holds a colon, so no
// two collapse keys of a device are the same.
const (
	collapseServer    = "server"
	collapseLinked    = "linked:"
	CollapseChallenge = "challenge"
)

// Ring schedules a doorbell for device naming the linked account reference names, or for the server's own changes when
// reference is empty, in the caller's transaction, so a restart loses none (proposal 0019). A doorbell not yet claimed
// absorbs it. Otherwise a linked account's is due now, so the second message of a burst rings as fast as the first, and
// the server's is due Pace after the last one's due time, or now, whichever is later, and that time becomes the last
// one's. A doorbell in flight, or backing off, is replaced by a new row that keeps when it first fell due, so a change
// committed while one is sent gets one of its own, and one that keeps failing still ages into the deferred-queue alert.
// A device with no registration, or a linked account with no endpoint on it, has nothing to ring.
func Ring(ctx context.Context, q *controldb.Queries, device, reference string, now time.Time) error {
	due := now.UnixMilli()
	if reference == "" {
		rungAt, err := q.ReadDeviceRungAt(ctx, device)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		due = max(due, rungAt+Pace.Milliseconds())
	} else {
		hasEndpoint, err := q.CheckPushLinkedAccount(ctx, controldb.CheckPushLinkedAccountParams{
			DeviceID: device, LinkedAccount: reference,
		})
		if err != nil || !hasEndpoint {
			return err
		}
	}
	bell := &serverv1.Doorbell{DeviceId: device, Login: reference}
	payload, err := proto.MarshalOptions{Deterministic: true}.Marshal(bell)
	if err != nil {
		return err
	}
	scheduled, err := q.ScheduleDeferredOnce(ctx, controldb.ScheduleDeferredOnceParams{
		Kind: serverv1.DeferredKind_DEFERRED_KIND_DOORBELL, Key: device + "/" + reference, DueAt: due, Payload: payload,
	})
	if err != nil || scheduled == 0 || reference != "" {
		return err
	}
	return q.SetDeviceRungAt(ctx, controldb.SetDeviceRungAtParams{DeviceID: device, RungAt: due})
}

// RingUser rings each of user's registered devices for the server's own changes, in the transaction that changed what
// GetState answers them.
func RingUser(ctx context.Context, q *controldb.Queries, user string, now time.Time) error {
	devices, err := q.ListRegisteredDevices(ctx, user)
	if err != nil {
		return err
	}
	for _, device := range devices {
		if err := Ring(ctx, q, device, "", now); err != nil {
			return err
		}
	}
	return nil
}

// Bells sends the doorbells Ring scheduled, and relays web pushes into them.
type Bells struct {
	control  *database.File
	gateways Gateways
}

// NewBells returns Bells over control.db, rung through gateways.
func NewBells(control *database.File, gateways Gateways) *Bells {
	return &Bells{control: control, gateways: gateways}
}

// Send is the doorbell's deferred handler: it rings the device's registration, under the linked account's collapse key
// or the server's, with a doorbell that names the linked account alone. A device whose registration has gone has
// nothing to ring. A token the gateway takes no install with is dropped with its registration, and its linked accounts'
// endpoints with it, unless the device has set another since. Any other failure keeps the doorbell, to retry; so does a
// payload that does not decode, which ages into the deferred-queue alert.
func (b *Bells) Send(ctx context.Context, _ string, payload []byte) error {
	var bell serverv1.Doorbell
	if err := proto.Unmarshal(payload, &bell); err != nil {
		return err
	}
	var reg controldb.ReadPushRegistrationRow
	err := b.control.Read(ctx, func(tx *sql.Tx) (err error) {
		reg, err = controldb.New(tx).ReadPushRegistration(ctx, bell.DeviceId)
		return err
	})
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	collapse := collapseServer
	if bell.Login != "" {
		collapse = collapseLinked + bell.Login
	}
	err = b.gateways.Send(ctx, reg.Gateway, reg.Token, collapse, &apiv1.Doorbell{Login: bell.Login})
	if !errors.Is(err, ErrGone) {
		return err
	}
	return b.control.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).DropPushToken(ctx, controldb.DropPushTokenParams{
			DeviceID: bell.DeviceId, Gateway: reg.Gateway, Token: reg.Token,
		})
	})
}

// Path is where the server takes web pushes: a linked account's endpoint is the server's public URL, Path and the
// endpoint's secret.
const Path = "/push/"

// Route is the push relay's route, which a chat app's web push reaches without a session (RFC §8.3's Web push row).
const Route logging.Name = "POST " + Path + "{secret}"

// RelayBytesMax bounds the body the relay is sent, which it drops unread: a web push's payload, at most 4096 bytes
// (RFC 8291), and its encryption's overhead.
const RelayBytesMax = 8 << 10

// retryAfter is how long a chat app waits to push again when the relay cannot take a push: about a write's wait.
const retryAfter = "10"

// MakeRelay returns the push relay: it looks the secret in the path up by its digest, then rings the doorbell of the
// linked account whose endpoint it is, keeping nothing of the push and reading none of it. It answers 201, as a push
// service does (RFC 8030); 410 for a secret no endpoint holds, so the chat app stops pushing to it; and 503 with a
// Retry-After when it cannot take the push.
func (b *Bells) MakeRelay() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, secret := r.Context(), digest.Sum(digest.PushSecret, r.PathValue("secret"))
		var endpoint controldb.FindPushLinkedAccountBySecretRow
		err := b.control.Read(ctx, func(tx *sql.Tx) (err error) {
			endpoint, err = controldb.New(tx).FindPushLinkedAccountBySecret(ctx, secret)
			return err
		})
		if err == nil {
			err = b.control.Write(ctx, func(tx *sql.Tx) error {
				return Ring(ctx, controldb.New(tx), endpoint.DeviceID, endpoint.LinkedAccount, time.Now())
			})
		}
		switch {
		case errors.Is(err, sql.ErrNoRows):
			w.WriteHeader(http.StatusGone)
		case err != nil:
			w.Header().Set("Retry-After", retryAfter)
			w.WriteHeader(http.StatusServiceUnavailable)
		default:
			w.WriteHeader(http.StatusCreated)
		}
	})
}
