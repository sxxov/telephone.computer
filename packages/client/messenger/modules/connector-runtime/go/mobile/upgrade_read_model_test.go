package mobile

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// testdata/pre-017-*.sql are `.dump`s of runtimes that the pre-017 code
// (commit dc862ea) opened and wrote through its own paths: an offline saved
// WhatsApp login, lineage, portals, ghosts, rooms with state, messages with
// media, a reply, a removal, a read marker, a send echo, legacy upload windows,
// a history notice, and bridge rows in every table that names the bridge or a
// Matrix ID. Synthetic device keys replace the random ones.
func openPre017Fixture(t *testing.T, network, file string) string {
	t.Helper()
	script, err := os.ReadFile(filepath.Join("testdata", file))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), network+".db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(string(script))
	if err := errorsJoin(err, db.Close()); err != nil {
		t.Fatalf("load %s: %v", file, err)
	}
	return path
}

func errorsJoin(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

// oldIdentifiers lists every table column that still holds a pre-C113 name.
func oldIdentifiers(t *testing.T, db *sql.DB) []string {
	t.Helper()
	rows, err := db.Query(`SELECT m.name, c.name FROM sqlite_master AS m JOIN pragma_table_info(m.name) AS c
		WHERE m.type = 'table' ORDER BY m.name, c.name`)
	if err != nil {
		t.Fatal(err)
	}
	var columns [][2]string
	for rows.Next() {
		var column [2]string
		if err := rows.Scan(&column[0], &column[1]); err != nil {
			t.Fatal(err)
		}
		columns = append(columns, column)
	}
	if err := errorsJoin(rows.Err(), rows.Close()); err != nil {
		t.Fatal(err)
	}
	var found []string
	for _, column := range columns {
		var count int
		err := db.QueryRow(`SELECT COUNT(*) FROM "` + column[0] + `" WHERE typeof("` + column[1] + `") = 'text' AND (
			"` + column[1] + `" GLOB '*telephone.local*' OR "` + column[1] + `" GLOB '*telephone-whatsapp*' OR
			"` + column[1] + `" GLOB '*telephone-instagram*' OR "` + column[1] + `" GLOB '*telephone-facebook_messenger*')`).Scan(&count)
		if err != nil {
			t.Fatal(err)
		}
		if count > 0 {
			found = append(found, column[0]+"."+column[1])
		}
	}
	return found
}

func TestUpgrade017RenamesEveryIdentifierAndReopensThePairedWhatsAppSession(t *testing.T) {
	path := openPre017Fixture(t, "whatsapp", "pre-017-whatsapp.sql")
	before, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	if old := oldIdentifiers(t, before); len(old) < 40 {
		t.Fatalf("fixture lacks old identifiers to rename: %v", old)
	}
	if err := before.Close(); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatalf("open pre-017 WhatsApp store: %v", err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close upgraded runtime: %v", err)
		}
	})
	if old := oldIdentifiers(t, runtime.db); len(old) != 0 {
		t.Fatalf("old identifiers left after upgrade 017: %v", old)
	}
	var violations int
	if err := runtime.db.QueryRow(`SELECT COUNT(*) FROM pragma_foreign_key_check`).Scan(&violations); err != nil || violations != 0 {
		t.Fatalf("foreign key violations after upgrade 017: %d, %v", violations, err)
	}
	var accounts linkedAccountPage
	encoded, err := runtime.ListLinkedAccounts(runtime.connectionID, runtime.generation, "", 10)
	if err != nil || json.Unmarshal([]byte(encoded), &accounts) != nil || len(accounts.Accounts) != 1 || accounts.Accounts[0].AccountID != "60123456789" {
		t.Fatalf("saved WhatsApp login was not restored after the rename: %s, %v", encoded, err)
	}
	login := runtime.bridge.GetCachedUserLoginByID("60123456789")
	if login == nil || login.BridgeID != localmatrix.BridgeID("whatsapp") || login.UserMXID != localmatrix.OwnerID || runtime.bridge.ID != localmatrix.BridgeID("whatsapp") {
		t.Fatalf("restored login identity: %+v", login)
	}
	if _, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation); err == nil || err.Error() != "WhatsApp account relinking requires review" {
		t.Fatalf("renamed retained source no longer guards fresh pairing: %v", err)
	}
	assertUpgradedWhatsAppData(t, runtime)
}

func assertUpgradedWhatsAppData(t *testing.T, runtime *Runtime) {
	t.Helper()
	ctx := context.Background()
	const firstEvent = "$08ec3585572108f63334106393cac82eb217a45087733fea0a2e36ab3861c5ed:" + localmatrix.ServerName
	var media, bridgeEvent string
	if err := runtime.db.QueryRow(`SELECT e.media_handle, m.mxid FROM local_event AS e JOIN message AS m ON m.id = e.message_id
		WHERE e.sequence = 1`).Scan(&media, &bridgeEvent); err != nil || bridgeEvent != firstEvent {
		t.Fatalf("bridge and local event IDs disagree: %q, %v", bridgeEvent, err)
	}
	// A replayed pre-017 message maps to its stored, renamed event ID.
	replayed, err := runtime.store.SaveInbound(ctx, localmatrix.InboundMessage{Network: "whatsapp", AccountID: "60123456789",
		PortalID: "60111111111@s.whatsapp.net", ReceiverID: "60123456789",
		MessageID: "60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000001", RevisionID: "0",
		SenderID: "60111111111", SourceTime: time.Date(2026, 10, 1, 8, 0, 0, 0, time.UTC), Text: "hello", MediaHandle: media})
	if err != nil || replayed != firstEvent {
		t.Fatalf("pre-017 message replay: %q, %v", replayed, err)
	}
	chats := callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 10}))
	chatKey := localmatrix.ChatKey("whatsapp", "60123456789", "60111111111@s.whatsapp.net")
	// The direct chat is titled by the other person's ghost, found through
	// the renamed bridge ID; whatsmeow holds no name for them, so by number
	// (C122).
	if len(chats.Chats) != 1 || chats.Chats[0].ChatKey != chatKey || chats.Chats[0].Title == nil || *chats.Chats[0].Title != "+60 11-111 1111" ||
		chats.Chats[0].UnreadCount != 0 || chats.Chats[0].LastEvent == nil || chats.Chats[0].LastEvent.Text != "mine" {
		t.Fatalf("upgraded chat list: %+v", chats)
	}
	timeline := callNative[readTimelineResponse](t, runtime, "readTimeline", nativeRequest(t, runtime, map[string]any{"limit": 10, "chatKey": chatKey}))
	if len(timeline.Events) != 4 || !timeline.Events[1].Removed || timeline.Events[2].ReplyTo == nil {
		t.Fatalf("upgraded timeline: %+v", timeline)
	}
	var epoch string
	if err := runtime.db.QueryRow(`SELECT epoch FROM local_account_lineage WHERE bridge_id = ? AND owner_id = ?`,
		localmatrix.WhatsAppBridgeID, localmatrix.OwnerID).Scan(&epoch); err != nil {
		t.Fatalf("renamed lineage: %v", err)
	}
	// The retained notice was reprojected under the renamed owner, so the same
	// source notification is a duplicate, not an identity conflict.
	outcome, err := runtime.store.EnqueueWhatsAppHistoryNotice(ctx, localmatrix.WhatsAppHistoryObservation{
		WhatsAppHistoryScope: localmatrix.WhatsAppHistoryScope{AccountID: "60123456789", LinkEpoch: epoch, CaptureGeneration: 1},
		SourceNotificationID: "notice-0001", DirectPath: "/direct", SyncType: 1,
		ObservedAt: time.Date(2026, 10, 5, 1, 2, 3, 4, time.UTC),
	})
	if err != nil || outcome != localmatrix.WhatsAppHistoryDuplicate {
		t.Fatalf("retained notice replay: %q, %v", outcome, err)
	}
}

func TestUpgrade017RenamesMessengerIdentifiersIncludingTheInstagramLoginDevice(t *testing.T) {
	path := openPre017Fixture(t, "facebook_messenger", "pre-017-facebook-messenger.sql")
	for round := range 2 {
		runtime, err := Open("facebook_messenger", path)
		if err != nil {
			t.Fatalf("open round %d: %v", round, err)
		}
		if old := oldIdentifiers(t, runtime.db); len(old) != 0 {
			t.Fatalf("old identifiers left after upgrade 017: %v", old)
		}
		var device string
		err = runtime.db.QueryRow(`SELECT device_id FROM meta_instagram_login_device WHERE bridge_id = ? AND user_mxid = ?`,
			localmatrix.BridgeID("facebook_messenger"), localmatrix.OwnerID).Scan(&device)
		if err != nil || device != "device-id" {
			t.Fatalf("Instagram login device is unreachable under the renamed owner: %q, %v", device, err)
		}
		var evidence int
		if err := runtime.db.QueryRow(`SELECT COUNT(*) FROM local_source_evidence AS s JOIN local_event AS e ON e.event_id = s.event_id
			WHERE e.event_id GLOB '*:` + localmatrix.ServerName + `'`).Scan(&evidence); err != nil || evidence != 1 {
			t.Fatalf("edit evidence lost its event: %d, %v", evidence, err)
		}
		chats := callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 10}))
		if len(chats.Chats) != 1 || chats.Chats[0].LastEvent == nil || chats.Chats[0].LastEvent.Text != "hi (edited)" ||
			!strings.HasPrefix(*chats.Chats[0].Avatar, "mxc://"+localmatrix.ServerName+"/") {
			t.Fatalf("upgraded Messenger chat list: %+v", chats)
		}
		if err := runtime.Close(); err != nil {
			t.Fatal(err)
		}
	}
}
