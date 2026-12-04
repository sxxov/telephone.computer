package phone

import (
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/shared/harness/sink"
)

// Each AppState line supplies one mutation. Whatsmeow dispatches that line and, for the mutations it handles, the
// following typed event. The test takes each dispatch before giving the fake another line.
func TestTheFakeServesChatStateThroughWhatsmeow(t *testing.T) {
	t.Parallel()
	entries := ReadRecordedCase(t, "chat-state")
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the fake reported %q", reported)
			}
		}()
		server := New(checked)
		client := server.LinkDeviceWithLID(user, types.NewADJID(user+"0", types.LIDDomain, 1))
		seen := WatchDispatched(client)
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
			if err := CompareDispatched(event, entry.Decoded); err != nil {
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

// The seed starts after the account received its key and initial collection versions. The fake's phone supplies them
// over the socket before the first recorded change. Take the resulting bootstrap events explicitly.
func shareAppStateKey(t *testing.T, server *Server, companion types.JID, seen *Dispatched) {
	t.Helper()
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
		if err := CompareDispatched(got, want); err != nil {
			t.Fatal(err)
		}
	}
}

// The replay substitutes a key the fake owns so the companion can authenticate each initial collection.
func TestTheRecordedAppStateKeyShareBootstrapsEveryCollection(t *testing.T) {
	t.Parallel()
	entries := ReadRecordedCase(t, "pairing-history")
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the fake reported %q", reported)
			}
		}()
		server := New(checked)
		account := findFirstMessage(t, entries).Info.Sender
		client := server.LinkDeviceWithLID(user, types.JID{User: account.User, Device: 1, Server: account.Server})
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		seen := WatchDispatched(client)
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
			if err := CompareDispatched(event, want); err != nil {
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
