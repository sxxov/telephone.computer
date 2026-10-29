//go:build fakeconnector

package mobile

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/connector-runtime/fakeconnector"
	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// End-to-end builds (build tag fakeconnector, M5) open WhatsApp as the
// scripted fake source: the app pairs, reads, syncs and sends as with
// WhatsApp, with no network. Release builds never set the tag (AP-09).

// defaultPairingDelay keeps the pairing code on screen long enough for a UI
// flow to see it. On an Android emulator a Maestro tap waits a few seconds for
// the screen to settle, which outlasted a 3 s code (M5b).
const defaultPairingDelay = 10 * time.Second

// fakePairingDelay is how long the fake phone holds the WhatsApp link before
// it accepts the code, as a Go duration ("120s"), or "" for the default. The
// end-to-end build sets it at link time from FAKE_SOURCE_PAIRING_DELAY
// (build-mobile.sh --fake-connector), so a capture run can keep the pairing
// window and its slides up long enough to capture each one (DR-13).
var fakePairingDelay = ""

// pairingDelayOf reads the build's setting: a positive Go duration, else the
// default (build-mobile.sh refuses any other value, so this is a backstop).
func pairingDelayOf(setting string) time.Duration {
	delay, err := time.ParseDuration(setting)
	if err != nil || delay <= 0 {
		return defaultPairingDelay
	}
	return delay
}

func endToEndSource() bridgev2.NetworkConnector {
	return fakeconnector.New(pairingDelayOf(fakePairingDelay), time.Now)
}

// wakeSource stands in for a source push in end-to-end builds: the fake
// source delivers one new message to each paired login, as WhatsApp delivers
// what it queued when the woken device connects. A failed arrival leaves the
// pass to its deadline.
func (runtime *Runtime) wakeSource(ctx context.Context) <-chan struct{} {
	fake, ok := runtime.bridge.Network.(*fakeconnector.Network)
	if !ok {
		return runtime.sourceCaughtUp(ctx)
	}
	done := make(chan struct{})
	go func() {
		if fake.Arrive(ctx) == nil {
			close(done)
		}
	}()
	return done
}

func (runtime *Runtime) dispatchSend(connectionID, generation string, chat chatRef, command localmatrix.SendCommand, file *outgoingFile, replyTo *sourceRef) (localmatrix.SendView, error) {
	fake, ok := runtime.bridge.Network.(*fakeconnector.Network)
	if !ok {
		return runtime.sendLocal(connectionID, generation, chat, command, file, replyTo)
	}
	return runtime.sendFake(fake, connectionID, generation, chat, command, replyTo)
}

// sendFake keeps the real send's durable steps (claim under the link epoch,
// dispatch marker, outcome) and hands the text to the fake source.
func (runtime *Runtime) sendFake(fake *fakeconnector.Network, connectionID, generation string, chat chatRef, command localmatrix.SendCommand, replyTo *sourceRef) (localmatrix.SendView, error) {
	runtime.mu.Lock()
	if runtime.closed || runtime.network != "whatsapp" || chat.Network != runtime.network ||
		connectionID != runtime.connectionID || generation != runtime.generation {
		runtime.mu.Unlock()
		return localmatrix.SendView{}, errors.New("stale or foreign send handle")
	}
	runtime.sendActive.Add(1)
	runtime.mu.Unlock()
	defer runtime.sendActive.Done()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := runtime.requireLinkedAccount(ctx, chat.AccountID); err != nil {
		return localmatrix.SendView{}, errors.Join(errSendUnavailable, err)
	}
	epoch, err := runtime.fakeSendScope(ctx, chat, replyTo)
	if err != nil {
		return localmatrix.SendView{}, err
	}
	if replyTo != nil {
		command.ReplyToMessageID, command.ReplyToPartID = replyTo.MessageID, replyTo.PartID
	}
	random := make([]byte, 9)
	if _, err := rand.Read(random); err != nil {
		return localmatrix.SendView{}, err
	}
	rawID := "3EB0" + strings.ToUpper(hex.EncodeToString(random))
	saved, newClaim, err := runtime.store.ClaimLinkedSend(ctx, command, rawID, database.NetworkTxnMXIDPrefix+rawID, epoch)
	if err != nil {
		return localmatrix.SendView{}, err
	}
	if newClaim {
		if _, err := runtime.store.BeginSendDispatch(ctx, chat.AccountID, command.CommandID, saved.SourceTransactionID); err != nil {
			return localmatrix.SendView{}, err
		}
		next := localmatrix.SendSourceConfirmed
		delivered := fakeconnector.Delivered{
			AccountID: chat.AccountID, ConversationID: chat.ConversationID,
			TransactionID: saved.SourceTransactionID, Text: command.Text, ReplyTo: command.ReplyToMessageID,
		}
		if attachment := command.Attachment; attachment != nil {
			delivered.Kind, delivered.FileName = attachment.Kind, attachment.Name
		}
		if fake.Deliver(delivered) != nil {
			next = localmatrix.SendOutcomeUnknown
		}
		if _, err := runtime.store.SetLinkedSendStatus(ctx, saved, epoch, next, true); err != nil {
			return localmatrix.SendView{}, errors.New("send outcome requires recovery")
		}
	}
	return runtime.savedSend(ctx, chat, command.CommandID)
}

// holdActionAccount registers a WhatsApp account's operation for a source
// action. The scripted source has no whatsmeow client to capture and nothing
// to hold: its actions (reactions) are in-memory handlers on its login's
// client, and the send gate already takes the writes one at a time. A target
// without a capture is what the actions that need WhatsApp's own client
// (leave, invite link, star) already refuse, as they do for Meta accounts.
func (runtime *Runtime) holdActionAccount(connectionID, generation, accountID string, cancel context.CancelFunc, target *actionTarget) (func(), error) {
	if _, ok := runtime.bridge.Network.(*fakeconnector.Network); !ok {
		return runtime.holdWhatsAppAccount(connectionID, generation, accountID, cancel, target)
	}
	return func() {}, nil
}

// fakeSendScope checks the chat and reply target as the real send does and
// returns the account's link epoch.
func (runtime *Runtime) fakeSendScope(ctx context.Context, chat chatRef, replyTo *sourceRef) (string, error) {
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	portal, err := runtime.bridge.DB.Portal.GetByKey(ctx, key)
	if err != nil {
		return "", fmt.Errorf("read send portal: %w", err)
	}
	if portal == nil || portal.MXID != runtime.bridge.Matrix.GenerateDeterministicRoomID(key) {
		return "", refused("send portal unavailable")
	}
	if replyTo != nil {
		reply, err := runtime.store.ReadReplyTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, replyTo.MessageID, replyTo.PartID, replyTo.RevisionID)
		if err != nil {
			return "", fmt.Errorf("read reply target: %w", err)
		}
		if reply == nil {
			return "", refused("reply target changed or unavailable")
		}
	}
	var epoch string
	err = runtime.db.QueryRowContext(ctx, `SELECT epoch FROM local_account_lineage WHERE network='whatsapp' AND account_id=? AND owner_id=? AND connection_id=? AND bridge_id='`+localmatrix.WhatsAppBridgeID+`'`,
		chat.AccountID, localmatrix.OwnerID, runtime.connectionID).Scan(&epoch)
	if errors.Is(err, sql.ErrNoRows) {
		return "", refused("send lineage unavailable")
	}
	if err != nil {
		return "", fmt.Errorf("read send lineage: %w", err)
	}
	return epoch, nil
}

// scriptedHistory is the scripted source's history as the checklist reads it:
// what the first replay has sent so far, in chunks (fakeconnector/history.go).
func (runtime *Runtime) scriptedHistory() func(context.Context) (devicesync.SourceHistory, error) {
	fake, ok := runtime.bridge.Network.(*fakeconnector.Network)
	if !ok {
		return nil
	}
	return func(context.Context) (devicesync.SourceHistory, error) {
		sent := fake.History()
		return devicesync.SourceHistory{Queued: sent.Queued, Received: sent.Received, Unbridged: sent.Unbridged,
			Progress: sent.Progress, Unavailable: sent.Unavailable}, nil
	}
}
