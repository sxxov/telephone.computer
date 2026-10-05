package localmatrix

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/rs/zerolog"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

type observedWorkFixtureRequest struct {
	Mode           string                 `json:"mode"`
	Path           string                 `json:"path"`
	Scope          PaidPreparationScope   `json:"scope,omitempty"`
	WindowID       int64                  `json:"windowId,omitempty"`
	AfterSequence  int64                  `json:"afterSequence,omitempty"`
	SubsetAfter    int64                  `json:"subsetAfter,omitempty"`
	AfterBatchID   string                 `json:"afterBatchId,omitempty"`
	Limit          int                    `json:"limit,omitempty"`
	MemberCount    int                    `json:"memberCount,omitempty"`
	MessageTexts   []string               `json:"messageTexts,omitempty"`
	ControlOrigin  string                 `json:"controlOrigin,omitempty"`
	ActorID        string                 `json:"actorId,omitempty"`
	InstallationID string                 `json:"installationId,omitempty"`
	Generation     string                 `json:"generation,omitempty"`
	BatchID        string                 `json:"batchId,omitempty"`
	BodySHA256     string                 `json:"bodySha256,omitempty"`
	UploadKind     string                 `json:"uploadKind,omitempty"`
	Transport      PaidUploadTransport    `json:"transport,omitempty"`
	Query          json.RawMessage        `json:"query,omitempty"`
	Lookup         PaidChatTerminalLookup `json:"lookup,omitempty"`
	Terminal       PaidChatTerminal       `json:"terminal,omitempty"`
}

// TestObservedWorkPathFixture is an offline fixture producer for the TS
// integration. Each invocation uses the caller-owned SQLite path, so prepare
// and read reopen the same Store database. The native bridge IQ/auth boundary
// is intentionally outside this synthetic fixture.
func TestObservedWorkPathFixture(t *testing.T) {
	requestPath := os.Getenv("OBSERVED_WORK_FIXTURE_REQUEST")
	if requestPath == "" {
		t.Skip("fixture request path not supplied")
	}
	encoded, err := os.ReadFile(requestPath)
	if err != nil {
		t.Fatal(err)
	}
	var request observedWorkFixtureRequest
	if err := json.Unmarshal(encoded, &request); err != nil {
		t.Fatal(err)
	}
	if request.Path == "" {
		t.Fatal("fixture database path is required")
	}
	ctx := context.Background()
	db, err := sql.Open("sqlite3", request.Path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	var result any
	switch request.Mode {
	case "prepare":
		if request.Scope.Validate() != nil {
			t.Fatal("invalid requested synthetic scope")
		}
		if _, err := db.ExecContext(ctx, `UPDATE local_identity SET connection_id=? WHERE singleton=1`, request.Scope.ConnectionID); err != nil {
			t.Fatal(err)
		}
		store, err = NewStore(ctx, db)
		if err != nil {
			t.Fatal(err)
		}
		matrix, err := NewConnector(store, "whatsapp")
		if err != nil {
			t.Fatal(err)
		}
		dbutilDB, err := dbutil.NewWithDB(db, "sqlite3")
		if err != nil {
			t.Fatal(err)
		}
		bridge := bridgev2.NewBridge("telephone-whatsapp", dbutilDB, zerolog.Nop(), &bridgeconfig.BridgeConfig{
			CommandPrefix: "!bridge", SplitPortals: true,
		}, matrix, &historyFixtureNetwork{}, commands.NewProcessor)
		if err := bridge.StartConnectors(ctx); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { bridge.StopWithTimeout(time.Second) })
		user, err := bridge.GetUserByMXID(ctx, OwnerID)
		if err != nil {
			t.Fatal(err)
		}
		login, err := user.NewLogin(ctx, &database.UserLogin{ID: networkid.UserLoginID(request.Scope.AccountID)}, &bridgev2.NewLoginParams{
			LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
				login.Client = &queueSendFixtureAPI{}
				return nil
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		epoch, err := store.RecordFirstWhatsAppLineage(ctx, string(bridge.ID), string(login.ID), "observed-work-link")
		if err != nil {
			t.Fatal(err)
		}
		if request.Scope.LinkEpoch != epoch {
			if _, err := db.ExecContext(ctx, `UPDATE local_account_lineage SET epoch=? WHERE account_id=?`, request.Scope.LinkEpoch, request.Scope.AccountID); err != nil {
				t.Fatal(err)
			}
		}
		scope := request.Scope
		memberCount := request.MemberCount
		if memberCount == 0 {
			memberCount = 1
		}
		if memberCount < 1 || memberCount > 100 {
			t.Fatalf("invalid fixture member count %d", memberCount)
		}
		if len(request.MessageTexts) != 0 && len(request.MessageTexts) != memberCount {
			t.Fatalf("fixture message text count %d does not match member count %d", len(request.MessageTexts), memberCount)
		}
		for index := 0; index < memberCount; index++ {
			messageID := "ordinary-source-message"
			if index > 0 {
				messageID = fmt.Sprintf("ordinary-source-message-%d", index+1)
			}
			message := lineageTestMessage(scope.AccountID, messageID)
			message.PortalID = scope.PortalID
			message.SourceTime = time.Date(2026, 10, 2, 11, 0, index, 0, time.UTC)
			message.Text = "ordinary source message"
			if index > 0 {
				message.Text = fmt.Sprintf("ordinary source message %d", index+1)
			}
			if len(request.MessageTexts) != 0 {
				message.Text = request.MessageTexts[index]
			}
			if len(message.Text) == 0 || len(message.Text) > 4096 {
				t.Fatalf("invalid fixture message text at member %d", index)
			}
			original := message.SourceTime
			message.OriginalMessageAt = &original
			if _, err := store.SaveInbound(ctx, message); err != nil {
				t.Fatal(err)
			}
		}
		txn, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		prepared, err := store.PreparePaidChatWindow(ctx, txn, scope, 0)
		if err != nil {
			_ = txn.Rollback()
			t.Fatal(err)
		}
		if err := txn.Commit(); err != nil {
			t.Fatal(err)
		}
		if (prepared.Kind != "prepared" && prepared.Kind != "replayed") || prepared.Window == nil {
			t.Fatalf("preparation = %+v", prepared)
		}
		window := prepared.Window.Window
		result = map[string]any{
			"scope": scope,
			"preparation": map[string]any{
				"version": 1, "kind": prepared.Kind, "connectionId": scope.ConnectionID,
				"generation": scope.ConnectionID, "scope": scope, "scopeId": strconv.FormatInt(prepared.ScopeID, 10), "cursorSequence": strconv.FormatInt(prepared.CursorSequence, 10),
				"window": map[string]any{
					"windowId": strconv.FormatInt(window.ID, 10), "afterSequence": strconv.FormatInt(window.AfterSequence, 10), "throughSequence": strconv.FormatInt(window.ThroughSequence, 10), "count": window.MemberCount,
					"identityDigest": window.IdentityDigest, "selected": prepared.Window.Selected, "deferred": prepared.Window.Deferred,
				},
			},
		}
	case "prepare_existing":
		if request.Scope.Validate() != nil {
			t.Fatal("invalid requested synthetic scope")
		}
		txn, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		prepared, err := store.PreparePaidChatWindow(ctx, txn, request.Scope, request.AfterSequence)
		if err != nil {
			_ = txn.Rollback()
			t.Fatal(err)
		}
		if err := txn.Commit(); err != nil {
			t.Fatal(err)
		}
		if (prepared.Kind != "prepared" && prepared.Kind != "replayed") || prepared.Window == nil {
			t.Fatalf("existing-store preparation = %+v", prepared)
		}
		window := prepared.Window.Window
		result = map[string]any{
			"scope": request.Scope,
			"preparation": map[string]any{
				"version": 1, "kind": prepared.Kind, "connectionId": request.Scope.ConnectionID,
				"generation": request.Scope.ConnectionID, "scope": request.Scope, "scopeId": strconv.FormatInt(prepared.ScopeID, 10), "cursorSequence": strconv.FormatInt(prepared.CursorSequence, 10),
				"window": map[string]any{
					"windowId": strconv.FormatInt(window.ID, 10), "afterSequence": strconv.FormatInt(window.AfterSequence, 10), "throughSequence": strconv.FormatInt(window.ThroughSequence, 10), "count": window.MemberCount,
					"identityDigest": window.IdentityDigest, "selected": prepared.Window.Selected, "deferred": prepared.Window.Deferred,
				},
			},
		}
	case "append_prepare":
		if request.Scope.Validate() != nil || len(request.MessageTexts) != 1 || len(request.MessageTexts[0]) == 0 || len(request.MessageTexts[0]) > 4096 {
			t.Fatal("invalid appended fixture message")
		}
		message := lineageTestMessage(request.Scope.AccountID, "available-next-batch-message")
		message.PortalID = request.Scope.PortalID
		message.SourceTime = time.Date(2026, 10, 2, 12, 0, 0, 0, time.UTC)
		message.Text = request.MessageTexts[0]
		original := message.SourceTime
		message.OriginalMessageAt = &original
		if _, err := store.SaveInbound(ctx, message); err != nil {
			t.Fatal(err)
		}
		txn, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		var cursorSequence int64
		if err := txn.QueryRowContext(ctx, `SELECT cursor_sequence FROM local_paid_prep_scope WHERE local_connection_id=? AND account_id=? AND portal_id=? ORDER BY scope_id DESC LIMIT 1`, request.Scope.ConnectionID, request.Scope.AccountID, request.Scope.PortalID).Scan(&cursorSequence); err != nil {
			_ = txn.Rollback()
			t.Fatal(err)
		}
		prepared, err := store.PreparePaidChatWindow(ctx, txn, request.Scope, cursorSequence)
		if err != nil {
			_ = txn.Rollback()
			t.Fatal(err)
		}
		if err := txn.Commit(); err != nil {
			t.Fatal(err)
		}
		if (prepared.Kind != "prepared" && prepared.Kind != "replayed") || prepared.Window == nil || prepared.Window.Window.MemberCount != 1 {
			t.Fatalf("appended preparation = %+v", prepared)
		}
		window := prepared.Window.Window
		result = map[string]any{
			"preparation": map[string]any{
				"kind":           prepared.Kind,
				"cursorSequence": strconv.FormatInt(prepared.CursorSequence, 10),
				"window": map[string]any{
					"windowId":        strconv.FormatInt(window.ID, 10),
					"afterSequence":   strconv.FormatInt(window.AfterSequence, 10),
					"throughSequence": strconv.FormatInt(window.ThroughSequence, 10),
					"count":           window.MemberCount,
					"identityDigest":  window.IdentityDigest,
				},
			},
		}
	case "read":
		if request.Scope.Validate() != nil || request.Transport.Validate() != nil || request.WindowID <= 0 || request.Generation == "" {
			t.Fatal("invalid read scope or runtime transport")
		}
		txn, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		upload, err := store.ReadPaidChatUpload(ctx, txn, request.Scope, request.Generation, request.WindowID, request.SubsetAfter, request.Transport)
		if err != nil {
			_ = txn.Rollback()
			t.Fatal(err)
		}
		if err := txn.Commit(); err != nil {
			t.Fatal(err)
		}
		if request.MemberCount < 1 || request.MemberCount > 100 || upload.Kind != "ready" || upload.ObservationCount != int64(request.MemberCount) {
			t.Fatalf("upload = %+v", upload)
		}
		result = map[string]any{"upload": map[string]any{
			"version": 1, "kind": "ready", "connectionId": request.Scope.ConnectionID,
			"generation": request.Generation, "scope": request.Scope, "scopeId": strconv.FormatInt(upload.ScopeID, 10),
			"windowId": strconv.FormatInt(upload.Window.ID, 10), "windowAfter": strconv.FormatInt(upload.Window.AfterSequence, 10), "windowThrough": strconv.FormatInt(upload.Window.ThroughSequence, 10),
			"windowIdentityDigest": upload.Window.IdentityDigest, "subsetAfter": strconv.FormatInt(upload.SubsetAfter, 10), "subsetThrough": strconv.FormatInt(upload.SubsetThrough, 10),
			"pending": upload.Pending, "deferred": upload.Deferred, "encoderVersion": upload.EncoderVersion,
			"batchId": upload.BatchID, "bodyJson": upload.BodyJSON, "bodySha256": upload.BodySHA256,
			"bodyBytes": upload.BodyBytes, "observationCount": upload.ObservationCount,
		}}
	case "context":
		var query struct {
			Version      int    `json:"version"`
			ConnectionID string `json:"connectionId"`
			Generation   string `json:"generation"`
			AccountID    string `json:"accountId"`
			Chat         struct {
				Network        string `json:"network"`
				AccountID      string `json:"accountId"`
				ConversationID string `json:"conversationId"`
			} `json:"chat"`
			Through *string `json:"throughSequence"`
			Kind    string  `json:"kind"`
			Sources []struct {
				MessageID  string  `json:"messageId"`
				PartID     *string `json:"partId"`
				RevisionID *string `json:"revisionId"`
			} `json:"sources"`
		}
		if json.Unmarshal(request.Query, &query) != nil || query.Kind != "ids" || query.Version != 1 || len(query.Sources) != 1 ||
			query.ConnectionID != request.Scope.ConnectionID || query.Generation != request.Scope.ConnectionID || query.AccountID != request.Scope.AccountID ||
			query.Chat.Network != request.Scope.Network || query.Chat.AccountID != request.Scope.AccountID || query.Chat.ConversationID != request.Scope.PortalID {
			t.Fatal("invalid local context query")
		}
		var through *int64
		if query.Through != nil {
			var value int64
			if _, err := fmt.Sscan(*query.Through, &value); err != nil {
				t.Fatal(err)
			}
			through = &value
		}
		source := query.Sources[0]
		contextResult, err := store.ReadLocalContext(ctx, ContextIDsQuery{
			ContextScope: ContextScope{Network: query.Chat.Network, AccountID: query.Chat.AccountID, PortalID: query.Chat.ConversationID, ThroughSequence: through},
			Sources:      []ContextSource{{MessageID: source.MessageID, PartID: source.PartID, RevisionID: source.RevisionID}},
		})
		if err != nil {
			t.Fatal(err)
		}
		ids := contextResult.(ContextIDsResult)
		items := make([]any, 0, len(ids.Items))
		for _, item := range ids.Items {
			requested := map[string]any{"chat": query.Chat, "messageId": item.Requested.MessageID}
			if item.Requested.PartID != nil {
				requested["partId"] = *item.Requested.PartID
			}
			if item.Requested.RevisionID != nil {
				requested["revisionId"] = *item.Requested.RevisionID
			}
			if item.Row == nil {
				items = append(items, map[string]any{"requested": requested, "status": item.Status})
				continue
			}
			message := item.Row.Message
			part := message.PartID
			rowSource := map[string]any{"chat": query.Chat, "messageId": message.MessageID, "partId": part}
			var original *string
			if message.OriginalMessageAt != nil {
				value := message.OriginalMessageAt.UTC().Format(time.RFC3339Nano)
				original = &value
			}
			var observed *string
			if message.ObservedAt != nil {
				value := message.ObservedAt.UTC().Format(time.RFC3339Nano)
				observed = &value
			}
			var reply any
			if message.ReplyToID != "" {
				reply = map[string]any{"chat": query.Chat, "messageId": message.ReplyToID, "partId": message.ReplyToPartID}
			}
			row := map[string]any{"status": "found", "rowKind": item.Row.RowKind, "sequence": strconv.FormatInt(message.Sequence, 10), "source": rowSource,
				"eventSourceTime": message.SourceTime.UTC().Format(time.RFC3339Nano), "observedAt": observed, "originalMessageAt": original,
				"text": message.Text, "mediaPresent": item.Row.MediaPresent, "replyTo": reply}
			items = append(items, map[string]any{"requested": requested, "status": item.Status, "row": row})
		}
		result = map[string]any{"result": map[string]any{"version": 1, "connectionId": query.ConnectionID, "generation": query.Generation, "accountId": query.AccountID,
			"chat": query.Chat, "requestedThroughSequence": query.Through, "kind": "ids", "status": "ok", "throughSequence": strconv.FormatInt(ids.ThroughSequence, 10),
			"coverage": "local_partial", "items": items}}
	case "upload_result":
		if request.Scope.Validate() != nil || request.Transport.Validate() != nil || request.BatchID == "" || request.BodySHA256 == "" || request.Generation == "" || (request.UploadKind != "received" && request.UploadKind != "unreplayable") {
			t.Fatal("invalid upload receipt")
		}
		txn, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := store.RecordPaidChatUploadResult(ctx, txn, request.Scope, request.Generation, request.BatchID, request.BodySHA256, request.Transport, request.UploadKind); err != nil {
			_ = txn.Rollback()
			t.Fatal(err)
		}
		if err := txn.Commit(); err != nil {
			t.Fatal(err)
		}
		result = map[string]any{"status": "recorded"}
	case "pending_terminals":
		if request.ControlOrigin == "" || request.ActorID == "" || request.InstallationID == "" || request.Limit < 1 || request.Limit > 10 {
			t.Fatal("invalid terminal listing scope")
		}
		txn, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		items, err := store.ListPendingPaidChatTerminals(ctx, txn, request.ControlOrigin, request.ActorID, request.InstallationID, request.AfterBatchID, request.Limit)
		if err != nil {
			_ = txn.Rollback()
			t.Fatal(err)
		}
		if err := txn.Commit(); err != nil {
			t.Fatal(err)
		}
		result = items
	case "terminal":
		if request.Scope.Validate() != nil || request.Lookup.Validate() != nil || request.Terminal.Validate() != nil {
			t.Fatal("invalid accepted terminal")
		}
		txn, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		status, err := store.RecordPaidChatTerminal(ctx, txn, request.Scope.ControlOrigin, request.Scope.ActorID, request.Scope.InstallationID, request.Lookup, request.Terminal)
		if err != nil {
			_ = txn.Rollback()
			t.Fatal(err)
		}
		if err := txn.Commit(); err != nil {
			t.Fatal(err)
		}
		result = map[string]any{"status": status}
	default:
		t.Fatalf("unsupported fixture mode %q", request.Mode)
	}
	if err := os.MkdirAll(filepath.Dir(requestPath), 0o700); err != nil {
		t.Fatal(err)
	}
	output, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(requestPath+".result", output, 0o600); err != nil {
		t.Fatal(err)
	}
}
