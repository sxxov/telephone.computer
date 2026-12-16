// Package account is the replay account (RFC 9.2, step 6, proposal 0045): the one WhatsApp account a replay build's
// core links, whose servers and primary phone core/replay/player plays from one recorded case. Install puts it under a
// core before the core starts. At Start it starts the player in a folder of the core's data directory, gives the core's
// network the player's settings, so every connection the network makes dials the player and nothing else, and adds the
// case's phone. Once a companion has linked, the phone serves the case's lines, in order, each once the companion has
// sent its receipt for the one before; a line whose socket closes before its receipt goes out again when the companion
// is back.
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

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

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

	mu     sync.Mutex
	server *player.Server // set, with phone, once the core has started
	phone  *player.Phone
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
	a.server, a.phone = server, phone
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
	_, phone, err := a.findStarted()
	if err != nil {
		return err
	}
	return phone.EnterPairingCode(code)
}

// SetOffline takes the account's servers away, as a network that drops takes WhatsApp's away from the companion: every
// socket the companion has open closes, and none opens until they are given back.
func (a *Account) SetOffline(offline bool) error {
	server, _, err := a.findStarted()
	if err != nil {
		return err
	}
	server.SetOffline(offline)
	return nil
}

// SetOfflineAfterLine takes the account's servers away, as SetOffline does, once the companion has taken the case's
// message line seq: its receipt sent.
func (a *Account) SetOfflineAfterLine(seq int) error {
	server, _, err := a.findStarted()
	if err != nil {
		return err
	}
	for _, entry := range a.entries {
		if message, ok := entry.Decoded.(*events.Message); ok && entry.Seq == seq {
			server.SetOfflineOnReceipt(message.Info.ID)
			return nil
		}
	}
	return fmt.Errorf("account: the case holds no message line %d", seq)
}

// findStarted is the account's player and phone, once the core has started.
func (a *Account) findStarted() (*player.Server, *player.Phone, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.phone == nil {
		return nil, nil, errors.New("account: the core has not started")
	}
	return a.server, a.phone, nil
}

// serve serves the case's lines to the companion in order, their times moved onto the start, each once it has logged
// in and sent its receipt for the one before. A line whose socket closes before its receipt goes out again on the
// companion's next login, as WhatsApp's server keeps a message until a device takes it.
func (a *Account) serve(ctx context.Context, server *player.Server, phone *player.Phone) error {
	companion := phone.FindCompanion()
	if _, err := server.AwaitCompanion(ctx, companion); err != nil {
		return err
	}
	start := time.Now()
	for i, entry := range a.entries {
		message, ok := entry.Decoded.(*events.Message)
		if !ok {
			continue
		}
		message = replay.MoveTimes(message, start).(*events.Message)
		if err := a.serveUntilTaken(ctx, server, companion, message, a.entries[i:], start); err != nil {
			return fmt.Errorf("line %d: %w", entry.Seq, err)
		}
	}
	return nil
}

// serveUntilTaken serves one message line, as serveMessage does, on the companion's login, and waits for its receipt:
// until the companion takes it, each login it makes takes it again.
func (a *Account) serveUntilTaken(ctx context.Context, server *player.Server, companion types.JID,
	message *events.Message, rest []replay.RecordingEntry, start time.Time,
) error {
	for {
		login, err := server.AwaitCompanion(ctx, companion)
		if err != nil {
			return err
		}
		served, err := a.serveMessage(server, companion, message, rest, start)
		switch {
		case errors.Is(err, player.ErrNoLogin) || errors.Is(err, player.ErrLoginClosed):
			continue
		case err != nil || !served:
			return err
		}
		err = server.AwaitReceipt(ctx, login, message.Info.ID)
		if !errors.Is(err, player.ErrLoginClosed) {
			return err
		}
	}
}

// serveMessage serves one message line of the case, its times moved, to companion, rest being it and the lines after, and
// says whether it did: a line it cannot serve as recorded, it leaves.
func (a *Account) serveMessage(server *player.Server, companion types.JID, message *events.Message,
	rest []replay.RecordingEntry, start time.Time,
) (bool, error) {
	protocol := message.Message.GetProtocolMessage()
	switch {
	case protocol.GetAppStateSyncKeyShare() != nil:
		_, err := server.ServeRecordedAppStateKeyShare(companion, message)
		return true, err
	case protocol.GetHistorySyncNotification() != nil:
		_, chunk := player.FindRecordedHistory(rest, protocol.GetHistorySyncNotification().GetSyncType())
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
