package mobile

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
	"telephone.computer/connector-runtime/localmatrix"
)

func TestWhatsAppPhoneSubmissionStaysBoundToAwaitingAttempt(t *testing.T) {
	done := make(chan struct{})
	close(done)
	ctx, cancel := context.WithCancel(context.Background())
	attempt := &whatsAppLoginAttempt{
		id: "attempt-a", ctx: ctx, cancel: cancel, done: done, phoneNumber: make(chan string, 1),
		latest: loginStatus{Status: "phone_number_required"},
	}
	runtime := &Runtime{network: "whatsapp", connectionID: "connection-a", generation: "generation-a", attempt: attempt}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "wrong-attempt", "+60123456789"); err == nil {
		t.Fatal("foreign login attempt submitted a phone number")
	}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "attempt-a", "0123456789"); err == nil {
		t.Fatal("non-international phone number was accepted")
	}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "attempt-a", "+60123456789"); err != nil {
		t.Fatal(err)
	}
	if got := <-attempt.phoneNumber; got != "+60123456789" {
		t.Fatal("submitted phone number changed")
	}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "attempt-a", "+60123456789"); err == nil {
		t.Fatal("duplicate phone submission was accepted")
	}
	if err := runtime.CancelWhatsAppPhoneLogin("connection-a", "generation-a", "attempt-a"); err != nil {
		t.Fatal(err)
	}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "attempt-a", "+60123456789"); err == nil {
		t.Fatal("cancelled phone attempt accepted input")
	}
}

func TestWhatsAppPhoneLoginRequestsInputBeforeSourceConnection(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	var identity struct {
		ConnectionID string `json:"connectionId"`
		Generation   string `json:"generation"`
	}
	if err := json.Unmarshal([]byte(runtime.Identity()), &identity); err != nil {
		t.Fatal(err)
	}
	started, err := runtime.StartWhatsAppPhoneLogin(identity.ConnectionID, identity.Generation)
	if err != nil {
		t.Fatal(err)
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(started), &status); err != nil || status.Status != "starting" || status.AttemptID == "" {
		t.Fatalf("invalid phone login start: %+v, %v", status, err)
	}
	next, err := runtime.NextWhatsAppPhoneLoginStep(identity.ConnectionID, identity.Generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(next), &status); err != nil || status.Status != "phone_number_required" {
		t.Fatalf("phone login did not request input: %+v, %v", status, err)
	}
	if err := runtime.CancelWhatsAppPhoneLogin(identity.ConnectionID, identity.Generation, status.AttemptID); err != nil {
		t.Fatal(err)
	}
}

func TestPinnedConnectorsStartWithoutSourceSessions(t *testing.T) {
	for _, network := range []string{"whatsapp", "facebook_messenger", "instagram"} {
		t.Run(network, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), network+".db")
			file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				t.Fatal(err)
			}
			if err := file.Close(); err != nil {
				t.Fatal(err)
			}
			runtime, err := openSource(network, path)
			if err != nil {
				t.Fatal(err)
			}
			var schemaVersion, schemaCompat int
			if err := runtime.db.QueryRowContext(context.Background(), `
				SELECT version, compat FROM local_schema_version`).Scan(
				&schemaVersion, &schemaCompat,
			); err != nil || schemaVersion != 27 || schemaCompat != 27 {
				t.Fatalf("opened local schema version/compat=%d/%d, %v; want 27/27", schemaVersion, schemaCompat, err)
			}
			owner, err := runtime.bridge.GetUserByMXID(context.Background(), localmatrix.OwnerID)
			if err != nil || !owner.Permissions.Login || !owner.Permissions.SendEvents || owner.Permissions.Commands {
				t.Fatalf("local owner permission boundary: %+v, %v", owner, err)
			}
			other, err := runtime.bridge.GetUserByMXID(context.Background(), id.UserID("@other:telephone.computer.local"))
			if err != nil || other.Permissions.Login || other.Permissions.SendEvents {
				t.Fatalf("foreign user permission boundary: %+v, %v", other, err)
			}
			var first struct {
				Version      int    `json:"version"`
				Network      string `json:"network"`
				ConnectionID string `json:"connectionId"`
				Generation   string `json:"generation"`
			}
			if err := json.Unmarshal([]byte(runtime.Identity()), &first); err != nil || first.Version != 1 || first.Network != network || first.ConnectionID == "" || first.Generation == "" {
				t.Fatalf("invalid local runtime identity: %+v, %v", first, err)
			}
			if _, err := runtime.ReadEvents(first.ConnectionID, "stale-generation", "account-1", "0", 1); err == nil {
				t.Fatal("stale local generation read accepted")
			}
			if _, err := runtime.ReadEvents(first.ConnectionID, first.Generation, "account-1", "0", 1); err == nil {
				t.Fatal("unlinked source account read accepted")
			}
			if _, err := runtime.ListLinkedAccounts(first.ConnectionID, "stale-generation", "", 10); err == nil {
				t.Fatal("stale handle listed local accounts")
			}
			inventoryJSON, err := runtime.ListLinkedAccounts(first.ConnectionID, first.Generation, "", 10)
			if err != nil {
				t.Fatal(err)
			}
			var inventory linkedAccountPage
			if err := json.Unmarshal([]byte(inventoryJSON), &inventory); err != nil ||
				inventory.Version != 1 || inventory.Network != network ||
				inventory.ConnectionID != first.ConnectionID ||
				inventory.Generation != first.Generation || len(inventory.Accounts) != 0 ||
				inventory.NextAfterAccountID != "" {
				t.Fatalf("invalid empty local account inventory: %+v, %v", inventory, err)
			}
			if _, err := runtime.ListLinkedAccounts(first.ConnectionID, first.Generation, "", 101); err == nil {
				t.Fatal("unbounded account inventory page accepted")
			}
			if err := runtime.Close(); err != nil {
				t.Fatal(err)
			}
			restarted, err := openSource(network, path)
			if err != nil {
				t.Fatal(err)
			}
			defer restarted.Close()
			var second struct {
				ConnectionID string `json:"connectionId"`
				Generation   string `json:"generation"`
			}
			if err := json.Unmarshal([]byte(restarted.Identity()), &second); err != nil || second.ConnectionID != first.ConnectionID || second.Generation == first.Generation {
				t.Fatalf("local connection/generation restart identity: %+v, %v", second, err)
			}
			if _, err := restarted.ListLinkedAccounts(first.ConnectionID, first.Generation, "", 10); err == nil {
				t.Fatal("old generation listed restarted account inventory")
			}
		})
	}
}

func recentTestRow(sequence int64, text, revision string, observedAt *time.Time) localmatrix.LocalMessage {
	return localmatrix.LocalMessage{
		Sequence:   sequence,
		EventID:    "$local-event-" + strconv.FormatInt(sequence, 10) + ":telephone.computer.local",
		ObservedAt: observedAt,
		InboundMessage: localmatrix.InboundMessage{
			Network: "whatsapp", AccountID: "account-a", PortalID: "chat-a",
			MessageID: "message-" + strconv.FormatInt(sequence, 10), RevisionID: revision,
			SenderID: "sender-a", SourceTime: time.Date(2026, 9, 30, 8, 0, 0, 0, time.UTC),
			Text: text,
		},
	}
}

func TestProjectLocalEventOriginalMessageTimeIsQualifiedAndExact(t *testing.T) {
	original := time.Date(2026, 9, 30, 8, 0, 0, 123456789, time.FixedZone("source", 5*60*60))
	row := recentTestRow(7, "known WhatsApp time", "0", nil)
	row.SourceTime = original
	row.OriginalMessageAt = &original
	projected := projectLocalEvent("whatsapp", "connection-a", "generation-a", row)
	want := "2026-09-30T03:00:00.123456789Z"
	if projected.Kind != "message" || projected.SourceTimestamp != want || projected.OriginalMessageAt != want {
		t.Fatalf("qualified WhatsApp timestamps must match at nanosecond precision: %+v", projected)
	}

	unknown := recentTestRow(6, "unknown time", "0", nil)
	encoded, err := json.Marshal(projectLocalEvent("whatsapp", "connection-a", "generation-a", unknown))
	if err != nil || strings.Contains(string(encoded), `"originalMessageAt"`) {
		t.Fatalf("unknown original time must be omitted: %s, %v", encoded, err)
	}

	changed := row
	changed.RevisionID = "messenger_ls_edit:1"
	encoded, err = json.Marshal(projectLocalEvent("whatsapp", "connection-a", "generation-a", changed))
	if err != nil || strings.Contains(string(encoded), `"originalMessageAt"`) {
		t.Fatalf("changed events must omit original message time: %s, %v", encoded, err)
	}

	otherNetwork := row
	otherNetwork.Network = "instagram"
	projected = projectLocalEvent("instagram", "connection-a", "generation-a", otherNetwork)
	if projected.Kind != "message" || projected.SourceTimestamp == "" || projected.OriginalMessageAt != "" {
		t.Fatalf("other networks must omit WhatsApp-only original time: %+v", projected)
	}
}

func TestProjectLocalEventPreservesEditRevisionOnly(t *testing.T) {
	for _, revision := range []string{"", "0", "messenger_ls_edit:9223372036854775807"} {
		t.Run(revision, func(t *testing.T) {
			row := recentTestRow(7, "revised message text", revision, nil)
			row.Network = "facebook_messenger"
			row.PartID = "part-a"
			row.ReplyToID = "parent-message"
			projected := projectLocalEvent(row.Network, "connection-a", "generation-a", row)
			if projected.Text == nil || *projected.Text != row.Text || projected.Source.MessageID != row.MessageID ||
				projected.Source.PartID == nil || *projected.Source.PartID != row.PartID {
				t.Fatalf("projection changed message identity or text: %+v", projected)
			}
			encoded, err := encodeRecentEventPage(row.Network, "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{row}, 1)
			if err != nil {
				t.Fatal(err)
			}
			var page recentEventPage
			if err := json.Unmarshal([]byte(encoded), &page); err != nil || len(page.Events) != 1 {
				t.Fatalf("encode/decode local page: %s, %v", encoded, err)
			}
			item := page.Events[0]
			if revision == "" || revision == "0" {
				if item.Kind != "message" || item.Source.RevisionID != "" ||
					item.ReplyTo == nil || item.ReplyTo.RevisionID != "" ||
					strings.Contains(encoded, `"revisionId"`) {
					t.Fatalf("ordinary message/reply must omit revision sentinel: %s", encoded)
				}
			} else if item.Kind != "message_changed" || item.Change != "edit" ||
				item.Source.RevisionID != revision || item.Text == nil || *item.Text != row.Text ||
				item.OriginalMessageAt != "" || item.SourceTimestamp != "" ||
				!strings.Contains(encoded, `"revisionId":"`+revision+`"`) {
				t.Fatalf("edit revision or existing projection semantics changed: %s", encoded)
			}
		})
	}
}

func TestProjectLocalEventDeletionOmitsMessageContentAndEmptyMessagesKeepText(t *testing.T) {
	observedAt := time.Date(2026, 9, 30, 9, 30, 0, 123_000_000, time.UTC)
	removed := recentTestRow(9, "scrubbed text", "messenger_ls_edit:1", &observedAt)
	removed.Removed = true
	removed.PartID = "removed-part"
	removed.SenderID = "sender-a"
	removed.SourceTime = time.Date(2026, 9, 30, 8, 0, 0, 0, time.UTC)
	removed.OriginalMessageAt = &removed.SourceTime
	removed.ReplyToID = "reply-target"
	removed.MediaHandle = "attachment-ref"
	projected := projectLocalEvent("whatsapp", "connection-a", "generation-a", removed)
	if projected.Kind != "message_changed" || projected.Change != "delete" ||
		projected.Source.MessageID != removed.MessageID || projected.Source.PartID != nil ||
		projected.Text != nil || projected.ObservedAt != observedAt.Format(time.RFC3339Nano) {
		t.Fatalf("whole-message deletion projection: %+v", projected)
	}
	encoded, err := json.Marshal(projected)
	if err != nil {
		t.Fatal(err)
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &object); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"text", "senderId", "sourceTimestamp", "originalMessageAt", "replyTo", "mediaHandle"} {
		if _, exists := object[field]; exists {
			t.Fatalf("deletion JSON contains %q: %s", field, encoded)
		}
	}
	var source map[string]json.RawMessage
	if err := json.Unmarshal(object["source"], &source); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"partId", "revisionId"} {
		if _, exists := source[field]; exists {
			t.Fatalf("deletion source contains %q: %s", field, encoded)
		}
	}

	empty := recentTestRow(8, "", "0", nil)
	encoded, err = json.Marshal(projectLocalEvent("whatsapp", "connection-a", "generation-a", empty))
	if err != nil || !strings.Contains(string(encoded), `"text":""`) {
		t.Fatalf("ordinary empty text must remain present: %s, %v", encoded, err)
	}
}

func TestEncodeRecentEventPageBoundsFullSerializedWrapper(t *testing.T) {
	row := recentTestRow(7, "", "0", nil)
	baseline, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{row}, 1)
	if err != nil {
		t.Fatal(err)
	}
	row.Text = strings.Repeat("x", maxPageBytes-len(baseline))
	exact, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{row}, 1)
	if err != nil || len(exact) != maxPageBytes {
		t.Fatalf("exact full-page byte limit: size=%d, err=%v", len(exact), err)
	}
	row.Text += "x"
	if _, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{row}, 1); err == nil {
		t.Fatal("first event exceeding full serialized page bound was accepted")
	}
}

func TestEncodeRecentEventPageBoundsOriginalTimeAndByteCutCursor(t *testing.T) {
	original := time.Date(2026, 9, 30, 8, 0, 0, 123456789, time.UTC)
	row := recentTestRow(7, "", "0", nil)
	row.SourceTime = original
	row.OriginalMessageAt = &original
	baseline, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{row}, 1)
	if err != nil {
		t.Fatal(err)
	}
	row.Text = strings.Repeat("x", maxPageBytes-len(baseline))
	exact, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{row}, 1)
	if err != nil || len(exact) != maxPageBytes {
		t.Fatalf("full wrapper byte limit includes original time: size=%d, err=%v", len(exact), err)
	}
	row.Text += "x"
	if _, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{row}, 1); err == nil {
		t.Fatal("original time bytes must count toward the full wrapper limit")
	}

	byteCutRows := []localmatrix.LocalMessage{
		recentTestRow(20, strings.Repeat("a", 400_000), "0", nil),
		recentTestRow(18, strings.Repeat("b", 400_000), "0", nil),
		recentTestRow(17, strings.Repeat("c", 300_000), "0", nil),
	}
	for index := 1; index < len(byteCutRows); index++ {
		byteCutRows[index].SourceTime = original
		byteCutRows[index].OriginalMessageAt = &original
	}
	cut, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", byteCutRows, 3)
	if err != nil {
		t.Fatal(err)
	}
	var page recentEventPage
	if err := json.Unmarshal([]byte(cut), &page); err != nil || len(page.Events) != 2 || page.NextOlderThan != "18" || page.NextOlderThan != page.Events[1].Sequence {
		t.Fatalf("byte cut cursor must follow last included original-time event: events=%d cursor=%q err=%v", len(page.Events), page.NextOlderThan, err)
	}
	if page.Events[1].OriginalMessageAt != original.Format(time.RFC3339Nano) || len(cut) > maxPageBytes {
		t.Fatalf("byte-cut page omitted included metadata or exceeded bound: event=%+v size=%d", page.Events[1], len(cut))
	}
}

func TestEncodeRecentEventPageEmptyLimitLookaheadAndByteCutCursor(t *testing.T) {
	empty, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", nil, 2)
	if err != nil {
		t.Fatal(err)
	}
	var emptyPage recentEventPage
	if err := json.Unmarshal([]byte(empty), &emptyPage); err != nil || len(emptyPage.Events) != 0 || emptyPage.NextOlderThan != "" {
		t.Fatalf("empty page shape: %+v, %v", emptyPage, err)
	}

	exactRows := []localmatrix.LocalMessage{recentTestRow(8, "exact", "0", nil), recentTestRow(7, "lookahead", "0", nil)}
	final, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", exactRows[:1], 1)
	if err != nil {
		t.Fatal(err)
	}
	var finalPage recentEventPage
	if err := json.Unmarshal([]byte(final), &finalPage); err != nil || len(finalPage.Events) != 1 || finalPage.NextOlderThan != "" {
		t.Fatalf("exact final page should have no older cursor: %+v, %v", finalPage, err)
	}
	exact, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", exactRows, 1)
	if err != nil {
		t.Fatal(err)
	}
	var exactPage recentEventPage
	if err := json.Unmarshal([]byte(exact), &exactPage); err != nil || len(exactPage.Events) != 1 || exactPage.Events[0].Sequence != "8" || exactPage.NextOlderThan != "8" {
		t.Fatalf("lookahead page/cursor: %+v, %v", exactPage, err)
	}

	byteCutRows := []localmatrix.LocalMessage{
		recentTestRow(20, strings.Repeat("a", 400_000), "0", nil),
		recentTestRow(18, strings.Repeat("b", 400_000), "0", nil),
		recentTestRow(17, strings.Repeat("c", 300_000), "0", nil),
	}
	cut, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", byteCutRows, 3)
	if err != nil {
		t.Fatal(err)
	}
	var cutPage recentEventPage
	if err := json.Unmarshal([]byte(cut), &cutPage); err != nil || len(cutPage.Events) != 2 || cutPage.NextOlderThan != cutPage.Events[1].Sequence || cutPage.NextOlderThan != "18" {
		t.Fatalf("byte cut must cursor at last included row: events=%d cursor=%q err=%v", len(cutPage.Events), cutPage.NextOlderThan, err)
	}
	if len(cut) > maxPageBytes {
		t.Fatalf("serialized page exceeded max bytes: %d", len(cut))
	}
}

func TestEncodeRecentEventPageOversizedFirstEventAndEditObservation(t *testing.T) {
	oversized := recentTestRow(4, strings.Repeat("z", maxPageBytes), "0", nil)
	if _, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{oversized}, 1); err == nil {
		t.Fatal("oversized first event did not return an error")
	}

	observedAt := time.Date(2026, 9, 30, 9, 30, 0, 123_000_000, time.UTC)
	edit := recentTestRow(3, "edited", "messenger_ls_edit:2", &observedAt)
	encoded, err := encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{edit}, 1)
	if err != nil {
		t.Fatal(err)
	}
	var page recentEventPage
	if err := json.Unmarshal([]byte(encoded), &page); err != nil || len(page.Events) != 1 || page.Events[0].Kind != "message_changed" || page.Events[0].Change != "edit" || page.Events[0].ObservedAt != observedAt.Format(time.RFC3339Nano) {
		t.Fatalf("edited event observation projection: %+v, %v", page, err)
	}

	legacy := recentTestRow(2, "legacy edit", "messenger_ls_edit:1", nil)
	encoded, err = encodeRecentEventPage("whatsapp", "connection-a", "generation-a", "account-a", []localmatrix.LocalMessage{legacy}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(encoded, `"observedAt"`) {
		t.Fatalf("unknown edit observation should be omitted: %s", encoded)
	}
}

func TestReadRecentEventsRejectsStaleForeignUnlinkedAndInvalidCursor(t *testing.T) {
	path := filepath.Join(t.TempDir(), "recent-events.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	var identity struct {
		ConnectionID string `json:"connectionId"`
		Generation   string `json:"generation"`
	}
	if err := json.Unmarshal([]byte(runtime.Identity()), &identity); err != nil {
		t.Fatal(err)
	}
	for _, request := range []struct {
		name, connectionID, generation, accountID, before string
	}{
		{name: "foreign connection", connectionID: "other-connection", generation: identity.Generation, accountID: "account-a"},
		{name: "stale generation", connectionID: identity.ConnectionID, generation: "old-generation", accountID: "account-a"},
		{name: "unlinked account", connectionID: identity.ConnectionID, generation: identity.Generation, accountID: "account-a"},
		{name: "zero cursor", connectionID: identity.ConnectionID, generation: identity.Generation, accountID: "account-a", before: "0"},
		{name: "leading zero cursor", connectionID: identity.ConnectionID, generation: identity.Generation, accountID: "account-a", before: "01"},
		{name: "overflow cursor", connectionID: identity.ConnectionID, generation: identity.Generation, accountID: "account-a", before: "9223372036854775808"},
	} {
		t.Run(request.name, func(t *testing.T) {
			if _, err := runtime.ReadRecentEvents(request.connectionID, request.generation, request.accountID, request.before, 1); err == nil {
				t.Fatal("invalid recent event read was accepted")
			}
		})
	}
}

func TestRuntimeRejectsUnprotectedOrUnsupportedDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connector.db")
	if err := os.WriteFile(path, nil, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := Open("whatsapp", path); err == nil {
		t.Fatal("world-readable connector database accepted")
	}
	if err := os.Chmod(path, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open("unlisted", path); err == nil {
		t.Fatal("unsupported source network accepted")
	}
}

func TestRuntimeRejectsAStoredLoginForAnotherLocalOwner(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connector.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	foreign := id.UserID("@other:telephone.computer.local")
	if err := runtime.bridge.DB.User.Insert(ctx, &database.User{MXID: foreign}); err != nil {
		t.Fatal(err)
	}
	if err := runtime.bridge.DB.UserLogin.Insert(ctx, &database.UserLogin{
		UserMXID: foreign, ID: networkid.UserLoginID("other-source-account"),
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.ListLinkedAccounts(runtime.connectionID, runtime.generation, "", 10); err == nil {
		t.Fatal("foreign local owner row was omitted from inventory error")
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := openSource("whatsapp", path); err == nil {
		t.Fatal("foreign local owner login restored")
	}
}
