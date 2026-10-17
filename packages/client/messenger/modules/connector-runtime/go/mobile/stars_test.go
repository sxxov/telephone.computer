package mobile

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waServerSync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// Stars (M14): WhatsApp's own app state, read and written with whatsmeow's own
// patches against fakeWhatsApp, once the account holds a key to write them.

// giveAppStateKey has the primary phone share a key, as it does after pairing.
func (fixture *chatFixture) giveAppStateKey(t *testing.T) {
	t.Helper()
	key := store.AppStateSyncKey{Data: make([]byte, 32), Fingerprint: []byte{1}, Timestamp: time.Now().UnixMilli()}
	for index := range key.Data {
		key.Data[index] = byte(index + 1)
	}
	if err := fixture.client.Client.Store.AppStateKeys.PutAppStateSyncKey(context.Background(), []byte{0, 1, 2, 3}, key); err != nil {
		t.Fatal(err)
	}
}

func (fixture *chatFixture) star(t *testing.T, conversation, messageID string, starred bool) string {
	t.Helper()
	return callSend[starMessageResponse](t, fixture.runtime, "starMessage", sendRequest(fixture.runtime, fixture.chat(conversation),
		map[string]any{"messageId": messageID, "starred": starred})).Outcome
}

func (fixture *chatFixture) stars(t *testing.T, conversation string, ids ...string) []string {
	t.Helper()
	return callNative[readStarsResponse](t, fixture.runtime, "readStars", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, conversation), "messageIds": ids})).Starred
}

func (fixture *chatFixture) starred(t *testing.T, conversation string) readStarredResponse {
	t.Helper()
	return callNative[readStarredResponse](t, fixture.runtime, "readStarred", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, conversation), "limit": 10}))
}

// patches are the app state patches the account sent, as the source's server got them.
func (fixture *chatFixture) patches(t *testing.T) []*waServerSync.SyncdPatch {
	t.Helper()
	var sent []*waServerSync.SyncdPatch
	for _, query := range fixture.server.queriesIn("w:sync:app:state") {
		collection, ok := query.GetOptionalChildByTag("sync", "collection")
		if !ok {
			continue
		}
		if patch, ok := collection.GetOptionalChildByTag("patch"); ok {
			var decoded waServerSync.SyncdPatch
			if err := proto.Unmarshal(patch.Content.([]byte), &decoded); err != nil {
				t.Fatal(err)
			}
			sent = append(sent, &decoded)
		}
	}
	return sent
}

func TestStarringAMessageSendsAnAppStatePatchAndKeepsTheStar(t *testing.T) {
	fixture := newChatFixture(t, "60123456931")
	peer := fixture.hearFromPeer(t, "2055550131")
	messageID := fixture.newestMessage(t, peer.String())

	// Without a key to write app state with, stars are not offered and nothing is sent.
	if features := fixture.features(t, peer.String()); features.Star || features.DeleteForMe {
		t.Fatalf("features before a key = %+v", features)
	}
	if got := fixture.star(t, peer.String(), messageID, true); got != "refused" || len(fixture.patches(t)) != 0 {
		t.Fatalf("starring without a key = %s", got)
	}

	fixture.giveAppStateKey(t)
	if features := fixture.features(t, peer.String()); !features.Star || features.DeleteForMe {
		t.Fatalf("features with a key = %+v: stars offered, delete for me never", features)
	}
	if got := fixture.star(t, peer.String(), messageID, true); got != "done" {
		t.Fatalf("star = %s", got)
	}
	patches := fixture.patches(t)
	if len(patches) != 1 || len(patches[0].GetMutations()) != 1 || patches[0].GetMutations()[0].GetOperation() != waServerSync.SyncdMutation_SET {
		t.Fatalf("the source got %d patches, want one star", len(patches))
	}
	if got := fixture.stars(t, peer.String(), messageID, "none"); len(got) != 1 || got[0] != messageID {
		t.Fatalf("stars = %v", got)
	}
	if list := fixture.starred(t, peer.String()); list.Count != 1 || len(list.Events) != 1 || list.Events[0].MessageID != messageID || list.Events[0].Text != "hello" {
		t.Fatalf("the starred list = %+v", list)
	}

	if got := fixture.star(t, peer.String(), messageID, false); got != "done" {
		t.Fatalf("unstar = %s", got)
	}
	if len(fixture.patches(t)) != 2 || len(fixture.stars(t, peer.String(), messageID)) != 0 || fixture.starred(t, peer.String()).Count != 0 {
		t.Fatal("an unstarred message is still starred")
	}
	if got := fixture.star(t, peer.String(), "nobody:nothing:3EB0NONE", true); got != "refused" {
		t.Fatalf("a message the phone lacks = %s", got)
	}
	fixture.runtime.policy.restrict(fixture.account, "checkpoint", time.Now().Add(time.Hour))
	if got := fixture.star(t, peer.String(), messageID, true); got != "unavailable" || len(fixture.patches(t)) != 2 {
		t.Fatalf("a held-back account = %s", got)
	}
}

func TestAStarMadeOnAnotherDeviceArrivesAndAMessageRemovedLeavesTheList(t *testing.T) {
	fixture := newChatFixture(t, "60123456932")
	peer := fixture.hearFromPeer(t, "2055550132")
	messageID := fixture.newestMessage(t, peer.String())
	star := func(starred bool) {
		fixture.client.Client.DangerousInternals().DispatchEvent(&events.Star{
			ChatJID: peer, SenderJID: peer, MessageID: "3EB0HELLO2055550132", Timestamp: time.Now(),
			Action: &waSyncAction.StarAction{Starred: proto.Bool(starred)},
		})
	}
	star(true)
	eventually(t, "the star", func() (bool, bool) { return true, len(fixture.stars(t, peer.String(), messageID)) == 1 })
	// A star for a message this phone never saw is not kept.
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Star{ChatJID: peer, SenderJID: peer, MessageID: "3EB0NEVERSEEN",
		Timestamp: time.Now(), Action: &waSyncAction.StarAction{Starred: proto.Bool(true)}})
	time.Sleep(50 * time.Millisecond)
	if list := fixture.starred(t, peer.String()); list.Count != 1 {
		t.Fatalf("starred = %+v", list)
	}
	// The account deletes the message for itself elsewhere: it leaves the starred list.
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.DeleteForMe{
		ChatJID: peer, SenderJID: peer, MessageID: "3EB0HELLO2055550132", Timestamp: time.Now()})
	eventually(t, "the removal", func() (bool, bool) { return true, fixture.starred(t, peer.String()).Count == 0 })
	star(false)
	time.Sleep(20 * time.Millisecond)
}
