package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

func openReadModelRuntime(t *testing.T, network string) *Runtime {
	t.Helper()
	path := filepath.Join(t.TempDir(), network+".db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource(network, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close read model runtime: %v", err)
		}
	})
	return runtime
}

func saveReadModelMessage(t *testing.T, runtime *Runtime, chat, messageID, text string, minute int) {
	t.Helper()
	_, err := runtime.store.SaveInbound(context.Background(), localmatrix.InboundMessage{
		Network: runtime.network, AccountID: "account", PortalID: chat, ReceiverID: "account", MessageID: messageID,
		RevisionID: "0", SenderID: "peer", SourceTime: time.Date(2026, 10, 1, 8, minute, 0, 0, time.UTC), Text: text,
	})
	if err != nil {
		t.Fatal(err)
	}
}

func nativeRequest(t testing.TB, runtime *Runtime, fields map[string]any) string {
	t.Helper()
	request := map[string]any{"network": runtime.network, "connectionId": runtime.connectionID, "generation": runtime.generation}
	for key, value := range fields {
		if value == nil {
			delete(request, key)
		} else {
			request[key] = value
		}
	}
	encoded, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func callNative[T any](t *testing.T, runtime *Runtime, method, request string) T {
	t.Helper()
	encoded, err := runtime.Call(method, request)
	if err != nil {
		t.Fatalf("%s: %v", method, err)
	}
	var response T
	decoder := json.NewDecoder(strings.NewReader(encoded))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&response); err != nil {
		t.Fatalf("%s response %s: %v", method, encoded, err)
	}
	return response
}

func TestNativeCallRoundTripsEveryReadMethod(t *testing.T) {
	runtime := openReadModelRuntime(t, "facebook_messenger")
	ctx := context.Background()
	saveReadModelMessage(t, runtime, "thread-a", "a1", "older", 0)
	saveReadModelMessage(t, runtime, "thread-a", "a2", "newer", 5)
	saveReadModelMessage(t, runtime, "thread-b", "b1", "newest", 9)
	if err := runtime.bridge.DB.Ghost.Insert(ctx, &database.Ghost{BridgeID: runtime.bridge.ID, ID: "peer", Name: "Peer",
		Identifiers: []string{}, Metadata: runtime.bridge.Network.GetDBMetaTypes().Ghost()}); err != nil {
		t.Fatal(err)
	}
	// The bridge stores identifiers as JSON; a source user known only by number has no name yet.
	if err := runtime.bridge.DB.Ghost.Insert(ctx, &database.Ghost{BridgeID: runtime.bridge.ID, ID: "caller",
		Identifiers: []string{"mailto:caller@example.test", "tel:+15550100002"}, Metadata: runtime.bridge.Network.GetDBMetaTypes().Ghost()}); err != nil {
		t.Fatal(err)
	}
	key := networkid.PortalKey{ID: "thread-a", Receiver: "account"}
	if err := runtime.bridge.DB.Portal.Insert(ctx, &database.Portal{BridgeID: runtime.bridge.ID, PortalKey: key,
		Name: "Thread A", RoomType: database.RoomTypeDM, Metadata: runtime.bridge.Network.GetDBMetaTypes().Portal()}); err != nil {
		t.Fatal(err)
	}

	first := callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 1}))
	if len(first.Chats) != 1 || first.Chats[0].ConversationID != "thread-b" || first.NextCursor == nil ||
		first.Chats[0].Network != "facebook_messenger" || first.Chats[0].LastEvent == nil || first.Chats[0].LastEvent.Text != "newest" {
		t.Fatalf("first chat page: %+v", first)
	}
	second := callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 1, "cursor": *first.NextCursor}))
	chatA := localmatrix.ChatKey("facebook_messenger", "account", "thread-a")
	if len(second.Chats) != 1 || second.Chats[0].ChatKey != chatA || second.NextCursor != nil ||
		second.Chats[0].Title == nil || *second.Chats[0].Title != "Thread A" || second.Chats[0].UnreadCount != 2 {
		t.Fatalf("second chat page: %+v", second)
	}

	timeline := callNative[readTimelineResponse](t, runtime, "readTimeline", nativeRequest(t, runtime, map[string]any{"chatKey": chatA, "limit": 1}))
	if timeline.ChatKey != chatA || len(timeline.Events) != 1 || timeline.Events[0].Text != "newer" || timeline.NextBeforeSeq == nil {
		t.Fatalf("first timeline page: %+v", timeline)
	}
	older := callNative[readTimelineResponse](t, runtime, "readTimeline", nativeRequest(t, runtime,
		map[string]any{"chatKey": chatA, "limit": 1, "beforeSeq": *timeline.NextBeforeSeq}))
	if len(older.Events) != 1 || older.Events[0].Text != "older" || older.NextBeforeSeq != nil || older.Events[0].ReplyTo != nil {
		t.Fatalf("second timeline page: %+v", older)
	}

	profiles := callNative[getProfilesResponse](t, runtime, "getProfiles", nativeRequest(t, runtime, map[string]any{"refs": []string{"nobody", "peer", "caller"}}))
	if len(profiles.Profiles) != 2 || profiles.Profiles[0].UserID != "peer" || profiles.Profiles[0].Name == nil ||
		*profiles.Profiles[0].Name != "Peer" || profiles.Profiles[0].Phone != nil || profiles.Profiles[0].Avatar != nil ||
		profiles.Profiles[0].PushName != nil || profiles.Profiles[0].BusinessName != nil {
		t.Fatalf("profiles: %+v", profiles)
	}
	if caller := profiles.Profiles[1]; caller.UserID != "caller" || caller.Name != nil || caller.Phone == nil || *caller.Phone != "+1 555-010-0002" {
		t.Fatalf("a number-only profile: %+v", caller)
	}
}

func TestNativeCallRejectsInvalidRequestsAndStaleHandles(t *testing.T) {
	runtime := openReadModelRuntime(t, "instagram")
	chatKey := strings.Repeat("a", 64)
	for name, test := range map[string]struct {
		method, request string
		want            error
	}{
		"unknown method":    {"readEverything", nativeRequest(t, runtime, map[string]any{"limit": 1}), errNativeMethod},
		"not an object":     {"listChats", `[]`, errNativeRequest},
		"null":              {"listChats", `null`, errNativeRequest},
		"missing limit":     {"listChats", nativeRequest(t, runtime, nil), errNativeRequest},
		"unknown field":     {"listChats", nativeRequest(t, runtime, map[string]any{"limit": 1, "sample": true}), errNativeRequest},
		"limit too large":   {"listChats", nativeRequest(t, runtime, map[string]any{"limit": 101}), errNativeRequest},
		"fractional limit":  {"listChats", nativeRequest(t, runtime, map[string]any{"limit": 1.5}), errNativeRequest},
		"string limit":      {"listChats", nativeRequest(t, runtime, map[string]any{"limit": "1"}), errNativeRequest},
		"null cursor":       {"listChats", strings.Replace(nativeRequest(t, runtime, map[string]any{"limit": 1}), "{", `{"cursor":null,`, 1), errNativeRequest},
		"malformed cursor":  {"listChats", nativeRequest(t, runtime, map[string]any{"limit": 1, "cursor": "x"}), errNativeRequest},
		"bad chat key":      {"readTimeline", nativeRequest(t, runtime, map[string]any{"limit": 1, "chatKey": "ABC"}), errNativeRequest},
		"zero sequence":     {"readTimeline", nativeRequest(t, runtime, map[string]any{"limit": 1, "chatKey": chatKey, "beforeSeq": "0"}), errNativeRequest},
		"sequence overflow": {"readTimeline", nativeRequest(t, runtime, map[string]any{"limit": 1, "chatKey": chatKey, "beforeSeq": "9999999999999999999"}), errNativeRequest},
		"no refs":           {"getProfiles", nativeRequest(t, runtime, map[string]any{"refs": []string{}}), errNativeRequest},
		"null ref":          {"getProfiles", nativeRequest(t, runtime, map[string]any{"refs": []any{nil}}), errNativeRequest},
		"oversized":         {"getProfiles", nativeRequest(t, runtime, map[string]any{"refs": []string{strings.Repeat("x", nativeRequestMaxBytes)}}), errNativeRequest},
	} {
		if _, err := runtime.Call(test.method, test.request); !errors.Is(err, test.want) {
			t.Errorf("%s: error %v, want %v", name, err, test.want)
		}
	}
	for name, fields := range map[string]map[string]any{
		"stale generation": {"limit": 1, "generation": "stale"},
		"foreign network":  {"limit": 1, "network": "whatsapp"},
		"foreign handle":   {"limit": 1, "connectionId": "other"},
	} {
		if _, err := runtime.Call("listChats", nativeRequest(t, runtime, fields)); err == nil || errors.Is(err, errNativeRequest) {
			t.Errorf("%s was not refused as a stale handle: %v", name, err)
		}
	}
	request := nativeRequest(t, runtime, map[string]any{"limit": 1})
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.Call("listChats", request); err == nil {
		t.Fatal("a closed runtime served a read")
	}
}

// A send or upload holds runtime.mu while it writes through the single writer
// connection. Read model calls go through the WAL reader pool instead.
func TestReadersDoNotBlockWhileASendOrUploadHoldsTheRuntimeMutex(t *testing.T) {
	runtime := openReadModelRuntime(t, "facebook_messenger")
	saveReadModelMessage(t, runtime, "thread", "committed", "committed", 0)
	chatKey := localmatrix.ChatKey("facebook_messenger", "account", "thread")
	ctx := context.Background()
	runtime.mu.Lock()
	writer, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		runtime.mu.Unlock()
		t.Fatal(err)
	}
	if _, err := writer.ExecContext(ctx, `UPDATE local_event SET text='uncommitted' WHERE message_id='committed'`); err != nil {
		t.Fatal(err)
	}
	type result struct {
		texts []string
		err   error
	}
	done := make(chan result, 1)
	go func() {
		var texts []string
		chats, err := runtime.Call("listChats", nativeRequest(t, runtime, map[string]any{"limit": 10}))
		if err == nil {
			var page listChatsResponse
			err = json.Unmarshal([]byte(chats), &page)
			for _, chat := range page.Chats {
				texts = append(texts, chat.LastEvent.Text)
			}
		}
		if err == nil {
			var timeline string
			timeline, err = runtime.Call("readTimeline", nativeRequest(t, runtime, map[string]any{"limit": 10, "chatKey": chatKey}))
			var page readTimelineResponse
			if err == nil {
				err = json.Unmarshal([]byte(timeline), &page)
			}
			for _, event := range page.Events {
				texts = append(texts, event.Text)
			}
		}
		if err == nil {
			_, err = runtime.Call("getProfiles", nativeRequest(t, runtime, map[string]any{"refs": []string{"peer"}}))
		}
		done <- result{texts, err}
	}()
	var got result
	select {
	case got = <-done:
	case <-time.After(5 * time.Second):
		t.Error("read model calls blocked behind the runtime mutex or the writer")
	}
	rollbackErr := writer.Rollback()
	runtime.mu.Unlock()
	if rollbackErr != nil {
		t.Fatal(rollbackErr)
	}
	if got.err != nil || strings.Join(got.texts, ",") != "committed,committed" {
		t.Fatalf("reads during the held write: %+v", got)
	}
}

// whatsAppContact writes one whatsmeow contact field for the linked device,
// as whatsmeow's store does.
func whatsAppContact(t *testing.T, runtime *Runtime, jid, column, value string) {
	t.Helper()
	ctx := context.Background()
	if _, err := runtime.db.ExecContext(ctx, `INSERT OR IGNORE INTO whatsmeow_device(jid, lid, registration_id, noise_key, identity_key,
		signed_pre_key, signed_pre_key_id, signed_pre_key_sig, adv_key, adv_details, adv_account_sig, adv_account_sig_key,
		adv_device_sig, platform, business_name, push_name)
		VALUES ('15550100001:1@s.whatsapp.net', '', 1, zeroblob(32), zeroblob(32), zeroblob(32), 1, zeroblob(64), zeroblob(32),
			zeroblob(1), zeroblob(64), zeroblob(32), zeroblob(64), '', '', '')`); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.db.ExecContext(ctx, `INSERT INTO whatsmeow_contacts(our_jid, their_jid, `+column+`)
		VALUES ('15550100001:1@s.whatsapp.net', ?, ?) ON CONFLICT (our_jid, their_jid) DO UPDATE SET `+column+` = excluded.`+column,
		jid, value); err != nil {
		t.Fatal(err)
	}
}

// The worker hears a sender's primary name (C122): saved, else business
// name, else push name, else number; never a placeholder or "~". Unnamed
// senders are left out.
func TestSyncNamesSendersBySavedThenBusinessThenPushNameThenNumber(t *testing.T) {
	runtime := openReadModelRuntime(t, "whatsapp")
	ctx := context.Background()
	for _, ghost := range []database.Ghost{
		{ID: "lid-1", Name: "Aisha Rahman"}, {ID: "15550100002", Name: "Ben"},
		{ID: "15550100003", Name: "+15550100003"}, {ID: "lid-3", Name: "Mei"}, {ID: "lid-4", Name: "template only"},
		{ID: "lid-6", Name: "Lychee Studio"}, {ID: "lid-7", Name: "Ben's Bikes"},
	} {
		ghost.BridgeID, ghost.Metadata, ghost.Identifiers = runtime.bridge.ID, runtime.bridge.Network.GetDBMetaTypes().Ghost(), []string{}
		if err := runtime.bridge.DB.Ghost.Insert(ctx, &ghost); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := runtime.db.ExecContext(ctx, `INSERT INTO whatsmeow_lid_map(lid, pn) VALUES ('1', '60123456789')`); err != nil {
		t.Fatal(err)
	}
	whatsAppContact(t, runtime, "60123456789@s.whatsapp.net", "full_name", "Aisha Rahman")
	whatsAppContact(t, runtime, "1@lid", "push_name", "Aisha")
	whatsAppContact(t, runtime, "15550100002@s.whatsapp.net", "push_name", "Ben")
	whatsAppContact(t, runtime, "3@lid", "push_name", "Mei")
	// A business with no push name, and one whose push name differs.
	whatsAppContact(t, runtime, "6@lid", "business_name", "Lychee Studio")
	whatsAppContact(t, runtime, "7@lid", "business_name", "Ben's Bikes")
	whatsAppContact(t, runtime, "7@lid", "push_name", "Ben")
	names, err := runtime.syncProfiles(ctx, []string{"lid-1", "15550100002", "15550100003", "lid-3", "lid-4", "lid-5", "lid-6", "lid-7"})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"lid-1": "Aisha Rahman", "15550100002": "Ben", "15550100003": "+1 555-010-0003", "lid-3": "Mei",
		"lid-6": "Lychee Studio", "lid-7": "Ben's Bikes"}
	if !maps.Equal(names, want) {
		t.Fatalf("sync names = %v, want %v", names, want)
	}
}
