package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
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

type lineageTestFixture struct {
	ctx    context.Context
	path   string
	db     *sql.DB
	store  *Store
	bridge *bridgev2.Bridge
	login  *bridgev2.UserLogin
}

func newLineageTestFixture(t *testing.T, accountID string) *lineageTestFixture {
	t.Helper()
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "lineage.db")
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	store, err := NewStore(ctx, db)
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
	bridge := bridgev2.NewBridge("telephone-computer-whatsapp", dbutilDB, zerolog.Nop(), &bridgeconfig.BridgeConfig{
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
	login, err := user.NewLogin(ctx, &database.UserLogin{ID: networkid.UserLoginID(accountID)}, &bridgev2.NewLoginParams{
		LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
			login.Client = &queueSendFixtureAPI{}
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	return &lineageTestFixture{ctx: ctx, path: path, db: db, store: store, bridge: bridge, login: login}
}

func lineageTestMessage(accountID, messageID string) InboundMessage {
	return InboundMessage{
		Network: "whatsapp", AccountID: accountID, PortalID: "chat-a", ReceiverID: accountID,
		MessageID: messageID, RevisionID: "0", SenderID: "peer-a",
		SourceTime: time.Date(2026, 10, 1, 1, 2, 3, 0, time.UTC), Text: "lineage test text",
	}
}

func localEventEpoch(t *testing.T, ctx context.Context, db *sql.DB, eventID string) sql.NullString {
	t.Helper()
	var epoch sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT link_epoch FROM local_event WHERE event_id=?`, eventID).Scan(&epoch); err != nil {
		t.Fatal(err)
	}
	return epoch
}

func localRemovalEpoch(t *testing.T, ctx context.Context, db *sql.DB, eventID string) sql.NullString {
	t.Helper()
	var epoch sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT link_epoch FROM local_message_removal WHERE event_id=?`, eventID).Scan(&epoch); err != nil {
		t.Fatal(err)
	}
	return epoch
}

func TestFirstWhatsAppLineageStampsOnlyNewObservations(t *testing.T) {
	fixture := newLineageTestFixture(t, "account-a")
	defer fixture.db.Close()

	before := lineageTestMessage("account-a", "before-marker")
	beforeEvent, err := fixture.store.SaveInbound(fixture.ctx, before)
	if err != nil {
		t.Fatal(err)
	}
	if epoch := localEventEpoch(t, fixture.ctx, fixture.db, beforeEvent); epoch.Valid {
		t.Fatalf("pre-marker event unexpectedly has lineage %q", epoch.String)
	}
	if replay, err := fixture.store.SaveInbound(fixture.ctx, before); err != nil || replay != beforeEvent {
		t.Fatalf("pre-marker replay changed event: %q, %v", replay, err)
	}
	originalTime := before.SourceTime
	before.OriginalMessageAt = &originalTime
	if replay, err := fixture.store.SaveInbound(fixture.ctx, before); err != nil || replay != beforeEvent {
		t.Fatalf("pre-marker enrichment changed event: %q, %v", replay, err)
	}
	if epoch := localEventEpoch(t, fixture.ctx, fixture.db, beforeEvent); epoch.Valid {
		t.Fatalf("pre-marker replay or enrichment promoted lineage to %q", epoch.String)
	}

	epoch, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), string(fixture.login.ID), "attempt-a")
	if err != nil || len(epoch) != 48 || strings.Trim(epoch, "0123456789abcdef") != "" {
		t.Fatalf("record first lineage: epoch=%q err=%v", epoch, err)
	}
	post := lineageTestMessage("account-a", "after-marker")
	postEvent, err := fixture.store.SaveInbound(fixture.ctx, post)
	if err != nil {
		t.Fatal(err)
	}
	if stamped := localEventEpoch(t, fixture.ctx, fixture.db, postEvent); !stamped.Valid || stamped.String != epoch {
		t.Fatalf("post-marker event lineage=%+v, want %q", stamped, epoch)
	}

	preRemoval, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
		Network: "whatsapp", AccountID: "account-a", PortalID: "chat-a", ReceiverID: "account-a",
		MessageID: "before-marker", MappedEventID: beforeEvent,
	})
	if err != nil {
		t.Fatal(err)
	}
	if stamped := localRemovalEpoch(t, fixture.ctx, fixture.db, preRemoval); !stamped.Valid || stamped.String != epoch {
		t.Fatalf("later removal lineage=%+v, want %q", stamped, epoch)
	}
	if stamped := localEventEpoch(t, fixture.ctx, fixture.db, beforeEvent); stamped.Valid {
		t.Fatalf("removal retroactively changed original lineage: %+v", stamped)
	}
	if replay, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
		Network: "whatsapp", AccountID: "account-a", PortalID: "chat-a", ReceiverID: "account-a",
		MessageID: "before-marker", MappedEventID: beforeEvent,
	}); err != nil || replay != preRemoval {
		t.Fatalf("old removal replay changed identity: %q, %v", replay, err)
	}
	events, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", "account-a", 0, 10)
	if err != nil || len(events) != 2 {
		t.Fatalf("removed event was not scrubbed and retained: %+v, %v", events, err)
	}
	var retainedRemoval bool
	for _, event := range events {
		if event.MessageID == "before-marker" && event.Removed && event.Text == "" {
			retainedRemoval = true
		}
	}
	if !retainedRemoval {
		t.Fatalf("removed original was not scrubbed and retained: %+v", events)
	}
}

func TestFirstWhatsAppLineageValidatesPersistedLoginAndAttempt(t *testing.T) {
	fixture := newLineageTestFixture(t, "account-a")
	defer fixture.db.Close()

	epoch, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "account-a", "attempt-a")
	if err != nil {
		t.Fatal(err)
	}
	replay, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "account-a", "attempt-a")
	if err != nil || replay != epoch {
		t.Fatalf("exact marker replay changed epoch: %q, %v", replay, err)
	}
	if _, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "account-a", "attempt-b"); err == nil {
		t.Fatal("different attempt overwrote retained first-pair lineage")
	}
	if _, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, "foreign-bridge", "account-a", "attempt-a"); err == nil {
		t.Fatal("foreign bridge was accepted")
	}
	if _, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "missing-account", "attempt-a"); err == nil {
		t.Fatal("missing persisted login was accepted")
	}
	if err := fixture.bridge.DB.UserLogin.Delete(fixture.ctx, fixture.login.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "account-a", "attempt-a"); err == nil {
		t.Fatal("exact attempt replay succeeded after persisted login deletion")
	}
	var count int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_account_lineage`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("retained lineage count=%d err=%v; want 1", count, err)
	}
}

func TestFirstWhatsAppLineageRejectsForeignOwnerAndRollsBackFailedInsert(t *testing.T) {
	fixture := newLineageTestFixture(t, "account-a")
	defer fixture.db.Close()
	if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE user_login SET user_mxid='@foreign:telephone.computer.local' WHERE id='account-a'`); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "account-a", "attempt-a"); err == nil {
		t.Fatal("login owned by a different local user was accepted")
	}
	if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE user_login SET user_mxid=? WHERE id='account-a'`, OwnerID); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.db.ExecContext(fixture.ctx, `CREATE TRIGGER reject_lineage BEFORE INSERT ON local_account_lineage BEGIN SELECT RAISE(ABORT,'fixture failure'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "account-a", "attempt-a"); err == nil {
		t.Fatal("trigger-rejected lineage insert unexpectedly succeeded")
	}
	var count int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_account_lineage`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed marker insert left lineage rows: count=%d err=%v", count, err)
	}
	if _, err := fixture.db.ExecContext(fixture.ctx, `DROP TRIGGER reject_lineage`); err != nil {
		t.Fatal(err)
	}
	cancelled, cancel := context.WithCancel(fixture.ctx)
	cancel()
	if _, err := fixture.store.RecordFirstWhatsAppLineage(cancelled, string(fixture.bridge.ID), "account-a", "attempt-a"); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled marker error=%v, want context.Canceled", err)
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_account_lineage`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("cancelled marker left lineage rows: count=%d err=%v", count, err)
	}
}

func TestFirstWhatsAppLineageSurvivesReopenAndDoesNotCertifyRelinking(t *testing.T) {
	fixture := newLineageTestFixture(t, "account-a")
	epoch, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "account-a", "attempt-a")
	if err != nil {
		t.Fatal(err)
	}
	message := lineageTestMessage("account-a", "after-reopen")
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
		t.Fatal(err)
	}
	var stamped sql.NullString
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT link_epoch FROM local_event WHERE message_id='after-reopen'`).Scan(&stamped); err != nil || !stamped.Valid || stamped.String != epoch {
		t.Fatalf("post-marker observation did not retain epoch: %+v, %v", stamped, err)
	}
	if err := fixture.bridge.DB.UserLogin.Delete(fixture.ctx, fixture.login.ID); err != nil {
		t.Fatal(err)
	}
	fixture.bridge.StopWithTimeout(time.Second)
	if err := fixture.db.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := sql.Open("sqlite3", fixture.path)
	if err != nil {
		t.Fatal(err)
	}
	reopened.SetMaxOpenConns(1)
	defer reopened.Close()
	reopenedStore, err := NewStore(fixture.ctx, reopened)
	if err != nil {
		t.Fatal(err)
	}
	var persistedEpoch string
	if err := reopened.QueryRowContext(fixture.ctx, `SELECT epoch FROM local_account_lineage WHERE network='whatsapp' AND account_id='account-a'`).Scan(&persistedEpoch); err != nil || persistedEpoch != epoch {
		t.Fatalf("reopened lineage=%q, %v; want %q", persistedEpoch, err, epoch)
	}
	postRestart := lineageTestMessage("account-a", "after-restart")
	if _, err := reopenedStore.SaveInbound(fixture.ctx, postRestart); err != nil {
		t.Fatal(err)
	}
	var restartEpoch string
	if err := reopened.QueryRowContext(fixture.ctx, `SELECT link_epoch FROM local_event WHERE message_id='after-restart'`).Scan(&restartEpoch); err != nil || restartEpoch != epoch {
		t.Fatalf("post-restart event lineage=%q, %v; want %q", restartEpoch, err, epoch)
	}
	if _, err := reopenedStore.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), "account-a", "attempt-a"); err == nil {
		t.Fatal("retained marker replay after source login deletion succeeded")
	}
}
