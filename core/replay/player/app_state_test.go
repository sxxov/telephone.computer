package player_test

import (
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/harness/phone"
	"telephone.computer/core/replay/player"
	"telephone.computer/shared/harness/sink"
)

// Each AppState line supplies one mutation. Whatsmeow dispatches that line and, for the mutations it handles, the
// following typed event. The test takes each dispatch before giving the fake another line.
func TestTheFakeServesChatStateThroughWhatsmeow(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "chat-state")
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the fake reported %q", reported)
			}
		}()
		server := phone.New(checked)
		client := server.LinkDeviceWithLID(user, types.NewADJID(user+"0", types.LIDDomain, 1))
		seen := phone.WatchDispatched(client)
		for _, entry := range entries {
			var err error
			switch line := entry.Decoded.(type) {
			case *events.Connected:
				err = client.Connect()
			case *events.AppState:
				err = server.ServeAppState(client.Store.GetJID(), line)
			case *events.OfflineSyncCompleted, *events.Archive, *events.Pin, *events.Mute, *events.MarkChatAsRead:
				// The greeting ends with offline sync. Each typed chat event follows its AppState event.
			default:
				t.Fatalf("line %d: the fake cannot serve a %s %s", entry.Seq, entry.Kind, entry.Type)
			}
			if err != nil {
				t.Fatalf("line %d (%s): %v", entry.Seq, entry.Type, err)
			}
			event, err := seen.Take(entry.Decoded)
			if err != nil {
				t.Fatalf("line %d: %v", entry.Seq, err)
			}
			if err := phone.CompareDispatched(event, entry.Decoded); err != nil {
				t.Fatalf("line %d: %v", entry.Seq, err)
			}
			if _, offline := entry.Decoded.(*events.OfflineSyncCompleted); offline {
				shareAppStateKey(t, server, client.Store.GetJID(), seen)
			}
		}
		for _, extra := range seen.TakeRest() {
			t.Errorf("the client dispatched a %T no line records", extra)
		}
	})
}

// A delete for me on the phone is a mutation of one message, which no recorded case holds: its index names the
// chat, the message, whether the user sent it, and its sender in a group ("0" in a DM). Whatsmeow dispatches the line
// and then a DeleteForMe naming that message.
func TestTheFakeServesADeleteForMeThroughWhatsmeow(t *testing.T) {
	t.Parallel()
	contact := types.NewJID("28641987568312", types.HiddenUserServer)
	group := types.NewJID("120363000000000001", types.GroupServer)
	for name, tc := range map[string]struct {
		chat     types.JID
		fromMe   string
		sender   string
		wantFrom types.JID
	}{
		"a contact's message in a DM":   {chat: contact, fromMe: "0", sender: "0"},
		"a member's message in a group": {chat: group, fromMe: "0", sender: contact.String(), wantFrom: contact},
		"the user's own message":        {chat: contact, fromMe: "1", sender: "0"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				checked := &sink.T{TB: t}
				defer func() {
					if reported := checked.End(); len(reported) > 0 {
						t.Errorf("the fake reported %q", reported)
					}
				}()
				server := phone.New(checked)
				client := server.LinkDeviceWithLID(user, types.NewADJID(user+"0", types.LIDDomain, 1))
				seen := phone.WatchDispatched(client)
				if err := client.Connect(); err != nil {
					t.Fatal(err)
				}
				for _, greeting := range []any{&events.Connected{}, &events.OfflineSyncCompleted{}} {
					if _, err := seen.Take(greeting); err != nil {
						t.Fatal(err)
					}
				}
				shareAppStateKey(t, server, client.Store.GetJID(), seen)

				at := time.Now()
				action := &waSyncAction.DeleteMessageForMeAction{DeleteMedia: proto.Bool(false),
					MessageTimestamp: proto.Int64(at.Add(-time.Minute).Unix())}
				line := &events.AppState{
					Index: []string{appstate.IndexDeleteMessageForMe, tc.chat.String(), "3EB0000000000001", tc.fromMe,
						tc.sender},
					SyncActionValue: &waSyncAction.SyncActionValue{Timestamp: proto.Int64(at.UnixMilli()),
						DeleteMessageForMeAction: action},
				}
				if err := server.ServeAppState(client.Store.GetJID(), line); err != nil {
					t.Fatal(err)
				}
				for _, want := range []any{line, &events.DeleteForMe{ChatJID: tc.chat, SenderJID: tc.wantFrom,
					IsFromMe: tc.fromMe == "1", MessageID: "3EB0000000000001", Timestamp: time.UnixMilli(at.UnixMilli()),
					Action: action}} {
					event, err := seen.Take(want)
					if err != nil {
						t.Fatal(err)
					}
					if err := phone.CompareDispatched(event, want); err != nil {
						t.Error(err)
					}
				}
				for _, extra := range seen.TakeRest() {
					t.Errorf("the client dispatched a %T the delete for me does not", extra)
				}
			})
		})
	}
}

// The seed starts after the account received its key and initial collection versions. The fake's phone supplies them
// over the socket before the first recorded change. Take the resulting bootstrap events explicitly.
func shareAppStateKey(t *testing.T, server *phone.Server, companion types.JID, seen *phone.Dispatched) {
	if err := server.ShareAppStateKey(companion); err != nil {
		t.Fatal(err)
	}
	message, err := seen.Take(&events.Message{})
	if err != nil {
		t.Fatal(err)
	}
	protocol := message.(*events.Message).Message.GetProtocolMessage()
	if protocol.GetType() != waE2E.ProtocolMessage_APP_STATE_SYNC_KEY_SHARE {
		t.Fatal("the client received no app-state key share message")
	}
	for _, name := range appstate.AllPatchNames {
		want := &events.AppStateSyncComplete{Name: name, Version: 1}
		got, err := seen.Take(want)
		if err != nil {
			t.Fatal(err)
		}
		if err := phone.CompareDispatched(got, want); err != nil {
			t.Fatal(err)
		}
	}
}

// The replay substitutes a key the fake owns so the companion can authenticate each initial collection.
func TestTheRecordedAppStateKeyShareBootstrapsEveryCollection(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "pairing-history")
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the fake reported %q", reported)
			}
		}()
		server := phone.New(checked)
		account := findFirstMessage(t, entries).Info.Sender
		client := server.LinkDeviceWithLID(user, player.MakeCompanionLID(account))
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		seen := phone.WatchDispatched(client)
		companion := client.Store.GetJID()
		for _, entry := range entries {
			want := entry.Decoded
			switch line := want.(type) {
			case *events.Message:
				if line.Message.GetProtocolMessage().GetAppStateSyncKeyShare() == nil {
					continue
				}
				key, err := server.FindAppStateKey(companion)
				if err != nil {
					t.Fatal(err)
				}
				message := replaceRecordedAppStateKey(line, key)
				if err := server.ServePhoneMessage(companion, message); err != nil {
					t.Fatal(err)
				}
				want = message
			case *events.AppStateSyncComplete:
			default:
				continue
			}
			event, err := seen.Take(want)
			if err != nil {
				t.Fatalf("line %d: %v", entry.Seq, err)
			}
			if err := phone.CompareDispatched(event, want); err != nil {
				t.Errorf("line %d: %v", entry.Seq, err)
			}
		}
		for _, extra := range seen.TakeRest() {
			t.Errorf("the client dispatched a %T no app-state line records", extra)
		}
	})
}

func replaceRecordedAppStateKey(line *events.Message, phoneKey *waE2E.AppStateSyncKey) *events.Message {
	served := *line
	served.Message, served.RawMessage = proto.CloneOf(line.Message), proto.CloneOf(line.RawMessage)
	for _, msg := range []*waE2E.Message{served.Message, served.RawMessage} {
		for _, key := range msg.GetProtocolMessage().GetAppStateSyncKeyShare().GetKeys() {
			// The fingerprint and time belong to the recorded share.
			key.KeyID.KeyID, key.KeyData.KeyData = phoneKey.GetKeyID().GetKeyID(), phoneKey.GetKeyData().GetKeyData()
		}
	}
	return &served
}
