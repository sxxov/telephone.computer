package linking_test

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-whatsapp/pkg/connector/wadb"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/util/dbutil"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	bridgedb "maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay/player"
	"telephone.computer/core/store"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	"telephone.computer/shared/harness/sink"
)

// Unlinking an account leaves nothing of it in core.sqlite or its WAL, and the phone's Linked devices no longer list
// this device. Before the unlink the account's own name, which its phone's first message carries, is in core.sqlite
// itself, checkpointed there as the core closed and started again; and the text of its second message is in the WAL.
// The name is also a contact's in the network file (bridgev2's ghost row), which no logout deletes: the account was the
// network's last, so the whole file goes with it. The core stays open through the unlink and the scan, as an app keeps
// it.
func TestUnlinkErasesTheAccountAndThePhoneForgetsTheDevice(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhoneWithLID(user, types.JID{User: self.User, Device: 1, Server: types.HiddenUserServer})
		data := t.TempDir()
		c := launch.StartCore(t, whatsapp.New(), server, data)
		done := app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		synctest.Wait()
		named := makePhoneMessage("named", "a message that names its sender", sink.Sentinel)
		if err := server.ServePhoneMessage(handset.FindCompanion(), named); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
		c = launch.StartCore(t, whatsapp.New(), server, data)
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		if _, err := c.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait() // the account connects again
		texted := makePhoneMessage("texted", sink.Sentinel, "")
		if err := server.ServePhoneMessage(handset.FindCompanion(), texted); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		files := []string{filepath.Join(data, "core.sqlite"), filepath.Join(data, "core.sqlite-wal")}
		for _, file := range files {
			if _, held, err := sink.FindSentinelInFile(file); err != nil || !held {
				t.Fatalf("%s holds none of the marker before the unlink (%v)", filepath.Base(file), err)
			}
		}
		network := filepath.Join(data, "networks", "whatsapp.sqlite")
		if named, err := sink.FindSentinelInDatabase(network); err != nil || !named {
			t.Fatalf("the network file and its WAL hold no contact named the marker before the unlink (%v)", err)
		}
		files = append(files, network, network+"-wal")
		if listed := server.ListCompanions(); len(listed) != 1 {
			t.Fatalf("the phone lists %v before the unlink; want the core's device", listed)
		}
		account := done.GetKind().GetComplete().GetAccountKey()
		unlinked, err := c.Services.Account.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: account})
		if err != nil {
			t.Fatal(err)
		}
		if unlinked.GetOutcome() != corev1.UnlinkOutcome_UNLINK_OUTCOME_UNLINKED {
			t.Errorf("online unlink answered %v", unlinked.GetOutcome())
		}
		synctest.Wait()
		for _, file := range files {
			if form, held, err := sink.FindSentinelInFile(file); err != nil || held {
				t.Errorf("%s after the unlink holds the marker: %t (%s), error: %v", filepath.Base(file), held, form, err)
			}
		}
		if listed := server.ListCompanions(); len(listed) != 0 {
			t.Errorf("the phone lists %v after the unlink; want none", listed)
		}
	})
}

func TestAnOfflineUnlinkScrubsOnlyItsOwnAccount(t *testing.T) {
	t.Parallel()
	notice, history := phone.FindRecentHistory(t, phone.ReadRecordedCase(t, "pairing-history"))
	conversation := history.GetConversations()[0]
	message := conversation.GetMessages()[0].GetMessage()
	message.Message = &waE2E.Message{Conversation: proto.String(sink.Sentinel)}
	history.Conversations = history.Conversations[:1]
	historyChat, err := types.ParseJID(conversation.GetID())
	if err != nil {
		t.Fatal(err)
	}
	synctest.Test(t, func(t *testing.T) {
		const other = "15550000002"
		server := phone.New(t)
		network := whatsapp.New()
		data := t.TempDir()
		c := launch.StartCore(t, network, server, data)
		t.Cleanup(func() {
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})

		group := player.Group{JID: types.NewJID("120363000000000001", types.GroupServer), Name: "A shared group",
			Participants: []player.GroupParticipant{
				{JID: types.NewJID(user, types.DefaultUserServer), Admin: true},
				{JID: types.NewJID(other, types.DefaultUserServer)},
			}}
		var accounts, chats [2]string
		var companions [2]types.JID
		handsets := [2]*player.Phone{
			server.AddPhoneWithLID(user, player.MakeCompanionLID(notice.Info.Sender)),
			server.AddPhone(other),
		}
		for i, number := range []string{user, other} {
			handset := handsets[i]
			done := app.LinkByCode(t, c.Services.Account, "Pairing code", number, handset.EnterPairingCode)
			accounts[i] = done.GetKind().GetComplete().GetAccountKey()
			companions[i] = handset.FindCompanion()
			synctest.Wait()
			if err := server.ServeGroupCreated(companions[i], group); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
			key := canon.FormatChatKey(network.Connector.GetName().NetworkID, number, string(waid.MakePortalID(group.JID)))
			chats[i] = key
			sent, err := c.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: key, Text: "A group message"})
			if err != nil || sent.GetQueued() == nil {
				t.Fatalf("account %d could not send to the group: %v, %v", i, sent, err)
			}
			synctest.Wait()
		}

		path := filepath.Join(data, "networks", network.Connector.GetName().NetworkID+".sqlite")
		db := openNetworkFile(t, path)
		kept, err := server.KeepMediaHistory(history, notice.Message.GetProtocolMessage().GetHistorySyncNotification())
		if err != nil {
			t.Fatal(err)
		}
		if err := server.ServeHistoryNotification(companions[0], notice, kept); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()

		devices := sqlstore.NewWithWrappedDB(db, nil)
		device, err := devices.GetDevice(t.Context(), companions[0])
		if err != nil || device == nil {
			t.Fatalf("the first account has no device before unlink: %v", err)
		}
		checkHistoryRows(t, wadb.New("", db, zerolog.Nop()), historyChat, true)
		checkNetworkFiles(t, path, device.IdentityKey.Priv[:], true)

		bridge := bridgedb.New("", bridgedb.MetaTypes{}, db)
		groupID := waid.MakePortalID(group.JID)
		first := networkid.PortalKey{ID: groupID, Receiver: user}
		second := networkid.PortalKey{ID: groupID, Receiver: other}
		checkGroupRows(t, bridge, first, true)
		beforeGroup := checkGroupRows(t, bridge, second, true)

		before := app.ReadTimeline(t, c.Services.Chat, chats[1])
		if len(before) != 1 || before[0].GetText() != "A group message" {
			t.Fatal("the second account's group must contain its message before unlink")
		}
		server.SetOffline(true)
		synctest.Wait()
		unlinked, err := c.Services.Account.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: accounts[0]})
		if err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if unlinked.GetOutcome() != corev1.UnlinkOutcome_UNLINK_OUTCOME_UNLINKED_HERE_ONLY {
			t.Errorf("offline unlink answered %v", unlinked.GetOutcome())
		}
		if len(server.ListCompanions()) != len(companions) {
			t.Error("offline unlink changed the phone's linked devices")
		}

		checkHistoryRows(t, wadb.New("", db, zerolog.Nop()), historyChat, false)
		if device, err := devices.GetDevice(t.Context(), companions[0]); err != nil || device != nil {
			t.Errorf("the unlinked account still has a device row: %t (%v)", device != nil, err)
		}
		if device, err := devices.GetDevice(t.Context(), companions[1]); err != nil || device == nil {
			t.Errorf("the second account lost its device row: %v", err)
		}
		checkGroupRows(t, bridge, first, false)
		if after := checkGroupRows(t, bridge, second, true); after != beforeGroup {
			t.Error("offline unlink changed the second account's group message in the network file")
		}
		checkNetworkFiles(t, path, device.IdentityKey.Priv[:], false)

		inbox := app.ReadInbox(t, c.Services.Inbox)
		if len(inbox) != 1 || inbox[0].GetKey() != chats[1] || inbox[0].GetAccountKey() != accounts[1] {
			t.Fatal("after unlink, the inbox must contain only the second account's copy of the group")
		}
		after := app.ReadTimeline(t, c.Services.Chat, chats[1])
		if len(after) != 1 || !proto.Equal(after[0], before[0]) {
			t.Fatal("unlink changed the second account's message")
		}
	})
}

func TestUnlinkAfterBackgroundAnswersHereOnlyOnEveryAttempt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhone(user)
		data := t.TempDir()
		c := launch.StartCore(t, whatsapp.New(), server, data)
		done := app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		synctest.Wait()
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
		c = launch.StartCore(t, whatsapp.New(), server, data)
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		if _, err := c.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if _, err := c.Services.Lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()

		req := &corev1.UnlinkRequest{AccountKey: done.GetKind().GetComplete().GetAccountKey()}
		for attempt := range 2 {
			unlinked, err := c.Services.Account.Unlink(t.Context(), req)
			if err != nil {
				t.Fatal(err)
			}
			if got, want := unlinked.GetOutcome(), corev1.UnlinkOutcome_UNLINK_OUTCOME_UNLINKED_HERE_ONLY; got != want {
				t.Errorf("unlink attempt %d answered %v, want %v", attempt+1, got, want)
			}
		}
		if listed := len(server.ListCompanions()); listed != 1 {
			t.Errorf("the phone lists %d devices after unlink, want its companion still listed", listed)
		}
	})
}

// A link started after the network's last account unlinked links on the bridge the unlink reopened, against the fake
// phone, as on a fresh install.
func TestALinkAfterTheLastAccountUnlinkedLinksOnTheReopenedBridge(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhone(user)
		c := launch.StartCore(t, whatsapp.New(), server, t.TempDir())
		defer func() {
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		done := app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		synctest.Wait()
		account := done.GetKind().GetComplete().GetAccountKey()
		if _, err := c.Services.Account.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: account}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		again := app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		if relinked := again.GetKind().GetComplete().GetAccountKey(); relinked != account {
			t.Errorf("the link after the unlink completed as %q; want %q", relinked, account)
		}
		if listed := server.ListCompanions(); len(listed) != 1 {
			t.Errorf("the phone lists %v after the second link; want the core's new device", listed)
		}
	})
}

func checkNetworkFiles(t *testing.T, path string, identity []byte, present bool) {
	file, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	wal, err := os.ReadFile(path + "-wal")
	if err != nil {
		t.Fatal(err)
	}
	if (len(wal) > 0) != present {
		t.Errorf("network WAL has frames: %t, want %t", len(wal) > 0, present)
	}
	if held := holdsBytes(t, path, identity); held != present {
		t.Errorf("network file or WAL holds the identity key: %t, want %t", held, present)
	}
	_, fileHoldsHistory := sink.FindSentinel(string(file))
	_, walHoldsHistory := sink.FindSentinel(string(wal))
	if present && (!bytes.Contains(file, identity) || !walHoldsHistory) {
		t.Fatal("before unlink the file must hold the identity key and the WAL must hold the history marker")
	}
	if held := fileHoldsHistory || walHoldsHistory; held != present {
		t.Errorf("network file or WAL holds the history marker: %t, want %t", held, present)
	}
}

// holdsBytes reports whether the network file at path, or its WAL, holds key.
func holdsBytes(t *testing.T, path string, key []byte) bool {
	held := false
	for _, file := range []string{path, path + "-wal"} {
		read, err := os.ReadFile(file)
		if err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
		held = held || bytes.Contains(read, key)
	}
	return held
}

func openNetworkFile(t *testing.T, path string) *dbutil.Database {
	sqlite, err := store.OpenNetwork(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := sqlite.Close(); err != nil {
			t.Error(err)
		}
	})
	// Keep the original key on disk before history sync writes its marker to the WAL.
	if err := database.CheckpointWAL(t.Context(), sqlite); err != nil {
		t.Fatal(err)
	}
	db, err := dbutil.NewWithDB(sqlite, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func checkHistoryRows(t *testing.T, db *wadb.Database, chat types.JID, present bool) {
	ctx := t.Context()
	conversation, err := db.Conversation.Get(ctx, user, chat)
	if err != nil || (conversation != nil) != present {
		t.Errorf("history conversation present: %t, want %t (%v)", conversation != nil, present, err)
	}
	count, err := db.Message.CountBetween(ctx, user, chat, nil, nil)
	if err != nil || (count > 0) != present {
		t.Errorf("history messages present: %t, want %t (%v)", count > 0, present, err)
	}
}

func checkGroupRows(t *testing.T, db *bridgedb.Database, key networkid.PortalKey, present bool) networkid.MessageID {
	ctx := t.Context()
	portal, err := db.Portal.GetByKey(ctx, key)
	if err != nil || (portal != nil) != present {
		t.Errorf("group portal present: %t, want %t (%v)", portal != nil, present, err)
	}
	message, err := db.Message.GetFirstPortalMessage(ctx, key)
	if err != nil || (message != nil) != present {
		t.Errorf("group message present: %t, want %t (%v)", message != nil, present, err)
	}
	if message == nil {
		return ""
	}
	return message.ID
}

// self is the LID of the account the phone links, which its own messages come from.
var self = types.JID{User: user + "0", Server: types.HiddenUserServer}

// makePhoneMessage is a text the account's phone sent to a contact: its id, its text, and the account's own name as
// WhatsApp's server notes it ("" for none).
func makePhoneMessage(id, text, name string) *events.Message {
	contact := types.JID{User: "15550000002", Server: types.DefaultUserServer}
	return &events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: contact, Sender: self, IsFromMe: true},
			ID: id, Timestamp: time.Now(), Type: "text", PushName: name},
		RawMessage: &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{DestinationJID: new(contact.String()),
			Message: &waE2E.Message{Conversation: new(text)}}},
	}
}
