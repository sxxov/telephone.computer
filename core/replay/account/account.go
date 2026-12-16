// Package account is the replay account (RFC 9.2, step 6, proposal 0045): the one WhatsApp account a replay build's
// core links, whose servers and primary phone core/replay/player plays from one recorded case. Install puts it under a
// core before the core starts. At Start it starts the player in a folder of the core's data directory, gives the core's
// network the player's settings, so every connection the network makes dials the player and nothing else, and adds the
// case's phone. Once a companion has linked, the phone serves the case's lines, in order, each once the companion has
// sent its receipt for the one before.
//
// Only the case's lines are served, each with its times moved onto the replay's start (replay.MoveTimes): the account
// builds no message, history or app state of its own. Two lines are served as a player must: the app-state key share
// carries the player's own key, since no recorded byte is key material, and a history notification names the chunk the
// player keeps, the case's recorded chunk, since the recorded blob is not the player's to serve. A line that answers a
// request the companion makes, and a notification whose chunk the case did not record, are not served.
//
// The phone is played by a person: a journey reads the code the app shows and types it on the phone, through the
// keypad (keypad.go). Only tests and the replay build import this package.
package account

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/replay"
	"telephone.computer/core/replay/player"
)

// Number is the replay account's phone number, as a person types it into the link screen: the case's own is scrubbed
// away, and the player names the account by the number its companion links with.
const Number = "+15550000001"

// folder is the replay's folder in the core's data directory: the player's device stores.
const folder = "replay"

// Account is a replay account under one core.
type Account struct {
	entries  []replay.RecordingEntry
	lid      types.JID // the LID the case's companion has: the account's, with the companion's device
	network  *bridge.Network
	reporter player.Reporter

	mu    sync.Mutex
	phone *player.Phone // set once the core has started
}

// Install makes the replay account of recording, a recorded case's lines, and puts it under c, whose network is network:
// c's Start first starts the account in its data directory. reporter takes what the player and the account cannot
// serve, and the work to do once its user is done with them.
func Install(c *core.Core, network *bridge.Network, recording []byte, reporter player.Reporter) (*Account, error) {
	entries, err := replay.ReadRecording(strings.NewReader(string(recording)))
	if err != nil {
		return nil, fmt.Errorf("account: %w", err)
	}
	lid, err := findAccountLID(entries)
	if err != nil {
		return nil, err
	}
	account := &Account{entries: entries, lid: player.MakeCompanionLID(lid), network: network, reporter: reporter}
	c.Services.Lifecycle = startingLifecycle{LifecycleService: c.Services.Lifecycle, account: account}
	return account, nil
}

// findAccountLID is the account's own LID, as the case's first message from its phone names it.
func findAccountLID(entries []replay.RecordingEntry) (types.JID, error) {
	for _, entry := range entries {
		if message, ok := entry.Decoded.(*events.Message); ok && message.Info.IsFromMe &&
			message.Info.Sender.Server == types.HiddenUserServer {
			return message.Info.Sender.ToNonAD(), nil
		}
	}
	return types.EmptyJID, errors.New("account: the case holds no message from the account's phone")
}

// startingLifecycle is the core's lifecycle, whose Start first starts the replay account.
type startingLifecycle struct {
	corev1.LifecycleService
	account *Account
}

func (l startingLifecycle) Start(ctx context.Context, req *corev1.StartRequest) (*corev1.StartResponse, error) {
	if err := l.account.start(req.GetDataDirectory()); err != nil {
		return nil, err
	}
	return l.LifecycleService.Start(ctx, req)
}

// start starts the player in the replay's folder of dir, once for the process, gives the network its settings, adds
// the case's phone and has it serve the case once a companion links.
func (a *Account) start(dir string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.phone != nil {
		return nil
	}
	stores := filepath.Join(dir, folder)
	if err := os.MkdirAll(stores, 0o700); err != nil {
		return fmt.Errorf("account: %w", err)
	}
	server, err := player.New(a.reporter, stores)
	if err != nil {
		return err
	}
	settings := server.MakeWebSettings()
	a.network.Dial = &settings
	phone, err := server.AddPhoneWithLID(strings.TrimPrefix(Number, "+"), a.lid)
	if err != nil {
		return err
	}
	a.phone = phone
	ctx, cancel := context.WithCancel(context.Background())
	var serving sync.WaitGroup
	serving.Go(func() {
		if err := a.serve(ctx, server, phone); err != nil && ctx.Err() == nil {
			a.reporter.ReportError("account: %v", err)
		}
	})
	a.reporter.RegisterCleanup(func() {
		cancel()
		serving.Wait()
	})
	return nil
}

// EnterPairingCode is the person typing code on the account's phone, as the app shows it.
func (a *Account) EnterPairingCode(code string) error {
	a.mu.Lock()
	phone := a.phone
	a.mu.Unlock()
	if phone == nil {
		return errors.New("account: the core has not started")
	}
	return phone.EnterPairingCode(code)
}

// serve waits for the companion to log in, then serves the case's lines to it in order, each once the companion has
// sent its receipt for the one before, their times moved onto now.
func (a *Account) serve(ctx context.Context, server *player.Server, phone *player.Phone) error {
	companion := phone.FindCompanion()
	if err := server.AwaitCompanion(ctx, companion); err != nil {
		return err
	}
	start := time.Now()
	for i, entry := range a.entries {
		message, ok := entry.Decoded.(*events.Message)
		if !ok {
			continue
		}
		message = replay.MoveTimes(message, start).(*events.Message)
		served, err := a.serveMessage(server, companion, message, a.entries[i+1:], start)
		if err != nil {
			return fmt.Errorf("line %d: %w", entry.Seq, err)
		}
		if !served {
			continue
		}
		if err := server.AwaitReceipt(ctx, message.Info.ID); err != nil {
			return err
		}
	}
	return nil
}

// serveMessage serves one message line of the case, its times moved, to companion, rest being the lines after it, and
// says whether it did: a line it cannot serve as recorded, it leaves.
func (a *Account) serveMessage(server *player.Server, companion types.JID, message *events.Message,
	rest []replay.RecordingEntry, start time.Time,
) (bool, error) {
	protocol := message.Message.GetProtocolMessage()
	switch {
	case protocol.GetAppStateSyncKeyShare() != nil:
		key, err := server.FindAppStateKey(companion)
		if err != nil {
			return false, err
		}
		shared := *message
		share := proto.CloneOf(protocol)
		share.AppStateSyncKeyShare = &waE2E.AppStateSyncKeyShare{Keys: []*waE2E.AppStateSyncKey{key}}
		shared.Message = &waE2E.Message{ProtocolMessage: share}
		shared.RawMessage = shared.Message
		return true, server.ServePhoneMessage(companion, &shared)
	case protocol.GetHistorySyncNotification() != nil:
		chunk := findRecordedChunk(rest, protocol.GetHistorySyncNotification().GetSyncType())
		if chunk == nil {
			return false, nil
		}
		kept, err := server.KeepMediaHistory(replay.MoveTimes(chunk, start).(*waHistorySync.HistorySync),
			protocol.GetHistorySyncNotification())
		if err != nil {
			return false, err
		}
		return true, server.ServeHistoryNotification(companion, message, kept)
	case protocol.GetPeerDataOperationRequestResponseMessage() != nil:
		return false, nil
	}
	return true, server.ServePhoneMessage(companion, message)
}

// findRecordedChunk is the chunk the case recorded for a history notification of kind, the first among the lines after
// it, or nil when the case recorded none.
func findRecordedChunk(rest []replay.RecordingEntry, kind waE2E.HistorySyncType) *waHistorySync.HistorySync {
	for _, entry := range rest {
		if history, ok := entry.Decoded.(*events.HistorySync); ok &&
			int32(history.Data.GetSyncType()) == int32(kind) {
			return history.Data
		}
	}
	return nil
}
