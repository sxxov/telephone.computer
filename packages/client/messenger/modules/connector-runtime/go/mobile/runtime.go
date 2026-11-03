package mobile

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/rs/zerolog"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/util/dbutil"
	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

type Runtime struct {
	mu             sync.Mutex
	bridge         *bridgev2.Bridge
	db             *sql.DB
	readers        *sql.DB
	readsClosed    atomic.Bool
	store          *localmatrix.Store
	network        string
	connectionID   string
	generation     string
	identityJSON   string
	closed         bool
	closeDone      chan struct{}
	closeErr       error
	attempt        *whatsAppLoginAttempt
	metaAttempt    *metaAttempt
	whatsAppSource *nativeWhatsAppConnector
	observerCancel context.CancelFunc
	sendActive     sync.WaitGroup
	sendOps        map[*whatsmeow.Client]context.CancelFunc
	changes        *localChanges
	syncStart      sync.Mutex
	syncMu         sync.Mutex
	syncService    *devicesync.Service
	syncConfig     string
	// setupSince is when the setup checklist was first asked about, in
	// milliseconds; a connection without a sync service is counted from it (setup.go).
	setupSince atomic.Int64

	// metaSendOps are the Messenger and Instagram sends in flight, by account.
	metaSendOps map[string]context.CancelFunc

	// policy and gate are the platform policy (account_policy.go, send_gate.go).
	policy       *accountPolicy
	gate         *sendGate
	policyCancel context.CancelFunc

	// attachments is this connector's attachment cache directory (C59), and
	// avatars and databasePath its kept avatars and database (unlink.go
	// removes all three).
	attachments  string
	avatars      string
	databasePath string
	// eraseOnClose has Close remove the database content and the files once
	// the connector stopped (unlink.go); set under mu before Close.
	eraseOnClose bool
	// media serves the app's avatar and attachment reads (M3d).
	media *mediaReads
	// openedSequence is the newest local event when Open started the
	// source; a first push pass shows only what arrived after it.
	openedSequence int64
	pushWatch      pushWatch
	// livePasses keeps what live passes read for the next push pass's outcome (push.go).
	livePasses livePasses
	// pushQuiet is how long a push pass waits for the store to stay quiet
	// after the source caught up (pushQuietFor).
	pushQuiet time.Duration
	// pairing are the WhatsApp login's step budgets; zero means the defaults
	// (pairing_limits.go), and a test sets shorter ones.
	pairing pairingBudgets
	// metaOnline and sourcePush serve Instagram and Messenger push (meta_push.go).
	metaOnline sourceOffline
	sourcePush sourcePush
	// drainStops ends background sync drains (background_sync.go).
	drainStops pushWatch

	// cookies is the sign-in window's cookie jar, set by the app (meta_web.go).
	cookies CookieSource
}

const maxPageBytes = 1_000_000

// maxReaders bounds the read-only pool. WAL readers do not block the single
// writer or each other; four covers the UI's concurrent list, timeline and
// profile reads.
const maxReaders = 4

type chatRef struct {
	Network        string `json:"network"`
	AccountID      string `json:"accountId"`
	ConversationID string `json:"conversationId"`
}

type sourceRef struct {
	Chat       chatRef `json:"chat"`
	MessageID  string  `json:"messageId"`
	PartID     *string `json:"partId,omitempty"`
	RevisionID string  `json:"revisionId,omitempty"`
}

type pageEvent struct {
	Version           int        `json:"version"`
	Kind              string     `json:"kind"`
	Sequence          string     `json:"sequence"`
	EventID           string     `json:"eventId,omitempty"`
	ConnectionID      string     `json:"connectionId"`
	Generation        string     `json:"generation"`
	Source            sourceRef  `json:"source"`
	SenderID          string     `json:"senderId,omitempty"`
	SourceTimestamp   string     `json:"sourceTimestamp,omitempty"`
	OriginalMessageAt string     `json:"originalMessageAt,omitempty"`
	ObservedAt        string     `json:"observedAt,omitempty"`
	Text              *string    `json:"text,omitempty"`
	ReplyTo           *sourceRef `json:"replyTo,omitempty"`
	MediaHandle       string     `json:"mediaHandle,omitempty"`
	Change            string     `json:"change,omitempty"`
}

type eventPage struct {
	Version      int         `json:"version"`
	ConnectionID string      `json:"connectionId"`
	Generation   string      `json:"generation"`
	Events       []pageEvent `json:"events"`
	Next         string      `json:"next,omitempty"`
}

type recentEventPage struct {
	Version       int         `json:"version"`
	ConnectionID  string      `json:"connectionId"`
	Generation    string      `json:"generation"`
	AccountID     string      `json:"accountId"`
	Events        []pageEvent `json:"events"`
	NextOlderThan string      `json:"nextOlderThan,omitempty"`
}

type linkedAccount struct {
	AccountID string `json:"accountId"`
}

type linkedAccountPage struct {
	Version            int             `json:"version"`
	Network            string          `json:"network"`
	ConnectionID       string          `json:"connectionId"`
	Generation         string          `json:"generation"`
	Accounts           []linkedAccount `json:"accounts"`
	NextAfterAccountID string          `json:"nextAfterAccountId,omitempty"`
}

type whatsAppLoginAttempt struct {
	id               string
	ctx              context.Context
	cancel           context.CancelFunc
	phoneNumber      chan string
	updated          chan struct{}
	done             chan struct{}
	latest           loginStatus
	statusVersion    uint64
	deliveredVersion uint64
	inputSubmitted   bool
	nextPending      bool
}

type loginStatus struct {
	Version     int    `json:"version"`
	AttemptID   string `json:"attemptId"`
	Status      string `json:"status"`
	PairingCode string `json:"pairingCode,omitempty"`
	AccountID   string `json:"accountId,omitempty"`
	Code        string `json:"code,omitempty"`
}

// whatsAppDisplaynameTemplate is a WhatsApp ghost's one name: the name the
// user saved (full, else first), else the business name, else the name the
// person set (push name), else their number. bridgev2 writes it into
// mentions and notices, so it is always readable; the read model names
// people from whatsmeow's separate fields instead (C122). It changes
// whenever what the app shows for the person changes, so the rename reaches
// the local adapter, which hints the person's direct chats. The source
// network is known from the Network enum, so it carries no "(WA)" suffix.
const whatsAppDisplaynameTemplate = `{{or .FullName .FirstName .BusinessName .PushName .Phone}}`

var internationalPhoneNumber = regexp.MustCompile(`^\+[1-9][0-9]{6,14}$`)
var whatsappPairingCode = regexp.MustCompile(`^[1-9A-HJ-NP-TV-Z]{4}-[1-9A-HJ-NP-TV-Z]{4}$`)
var recentEventCursor = regexp.MustCompile(`^[1-9][0-9]{0,18}$`)

func Version() string {
	return "mautrix-v0.2609.0-local-v19"
}

// openReaders opens the read-only WAL pool that read model calls use, so reads
// never queue behind the single writer connection or the runtime mutex.
func openReaders(protectedPath string) (*sql.DB, error) {
	uri := (&url.URL{Scheme: "file", Path: protectedPath, RawQuery: "mode=ro&_busy_timeout=5000&_query_only=true"}).String()
	readers, err := sql.Open("sqlite3", uri)
	if err != nil {
		return nil, fmt.Errorf("open local read pool: %w", err)
	}
	readers.SetMaxOpenConns(maxReaders)
	readers.SetMaxIdleConns(maxReaders)
	var mode string
	if err := readers.QueryRowContext(context.Background(), `PRAGMA journal_mode`).Scan(&mode); err != nil {
		return nil, errors.Join(fmt.Errorf("check local read pool: %w", err), readers.Close())
	}
	if mode != "wal" {
		return nil, errors.Join(fmt.Errorf("local read pool journal mode is %q, not wal", mode), readers.Close())
	}
	return readers, nil
}

// Open accepts only a file that the native platform created in protected storage.
// The file path must never originate in JavaScript.
func Open(network, protectedPath string) (*Runtime, error) {
	return openRuntime(network, protectedPath, endToEndSource)
}

// openRuntime is Open with the end-to-end source passed in: nil from it means
// the real source. An end-to-end build's Open pairs WhatsApp with the scripted
// source, so a test of the real WhatsApp source passes a function that
// returns nil and runs under either build.
func openRuntime(network, protectedPath string, endToEnd func() bridgev2.NetworkConnector) (*Runtime, error) {
	if !filepath.IsAbs(protectedPath) {
		return nil, errors.New("protected connector database path must be absolute")
	}
	info, err := os.Lstat(protectedPath)
	if err != nil {
		return nil, fmt.Errorf("protected connector database unavailable: %w", err)
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("connector database is not a private regular file")
	}

	var source bridgev2.NetworkConnector
	var whatsAppSource *nativeWhatsAppConnector
	switch network {
	case "whatsapp":
		// End-to-end builds pair with a scripted source instead (M5);
		// release builds have none.
		if source = endToEnd(); source != nil {
			break
		}
		whatsAppSource = newNativeWhatsAppConnector()
		if err := loadWhatsAppConfig(&whatsAppSource.Config); err != nil {
			return nil, fmt.Errorf("WhatsApp connector configuration unavailable: %w", err)
		}
		source = whatsAppSource
	case "facebook_messenger":
		messenger, err := newMessengerConnector()
		if err != nil {
			return nil, fmt.Errorf("Messenger connector configuration unavailable: %w", err)
		}
		source = messenger
	case "instagram":
		instagram, err := newInstagramConnector()
		if err != nil {
			return nil, fmt.Errorf("Instagram connector configuration unavailable: %w", err)
		}
		source = instagram
	default:
		return nil, errors.New("unsupported source network")
	}
	bridgeConfig, err := newBridgeConfig(network)
	if err != nil {
		return nil, fmt.Errorf("bridge configuration unavailable: %w", err)
	}
	attachments, err := attachmentCache(protectedPath, network)
	if err != nil {
		return nil, err
	}
	uri := (&url.URL{Scheme: "file", Path: protectedPath, RawQuery: "_busy_timeout=5000&_foreign_keys=on&_journal_mode=WAL&_secure_delete=on"}).String()
	db, err := sql.Open("sqlite3", uri)
	if err != nil {
		return nil, fmt.Errorf("open protected connector database: %w", err)
	}
	db.SetMaxOpenConns(1)
	if err := db.PingContext(context.Background()); err != nil {
		db.Close()
		return nil, fmt.Errorf("ping protected connector database: %w", err)
	}
	store, err := localmatrix.NewStore(context.Background(), db)
	if err != nil {
		db.Close()
		return nil, err
	}
	if err := store.ReconcileInterruptedLinkedSends(context.Background()); err != nil {
		db.Close()
		return nil, err
	}
	generation := make([]byte, 24)
	if _, err := rand.Read(generation); err != nil {
		db.Close()
		return nil, err
	}
	identity, err := json.Marshal(struct {
		Version      int    `json:"version"`
		Network      string `json:"network"`
		ConnectionID string `json:"connectionId"`
		Generation   string `json:"generation"`
	}{1, network, store.ConnectionID(), hex.EncodeToString(generation)})
	if err != nil {
		db.Close()
		return nil, err
	}
	matrix, err := localmatrix.NewConnector(store, network)
	if err != nil {
		db.Close()
		return nil, err
	}
	// Avatars a source gives only as a download are kept in this directory
	// when they change (M3f).
	avatars, err := avatarDirectory(protectedPath, network)
	if err == nil {
		err = matrix.KeepAvatarsIn(avatars, nativeMediaMaxBytes)
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	dbutilDB, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		db.Close()
		return nil, err
	}
	readers, err := openReaders(protectedPath)
	if err != nil {
		db.Close()
		return nil, err
	}
	var openedSequence int64
	if err := db.QueryRowContext(context.Background(), `SELECT COALESCE(MAX(sequence), 0) FROM local_event`).Scan(&openedSequence); err != nil {
		return nil, errors.Join(fmt.Errorf("read newest local event: %w", err), readers.Close(), db.Close())
	}
	bridge := bridgev2.NewBridge(
		localmatrix.BridgeID(network), dbutilDB, zerolog.New(io.Discard),
		bridgeConfig, matrix, source, commands.NewProcessor,
	)
	// Direct media (M3d): the sources mint a local handle for each avatar
	// and attachment instead of reuploading its bytes, which the local
	// adapter refuses; the app reads one on demand (readMedia).
	if direct, ok := source.(bridgev2.DirectMediableNetwork); ok {
		direct.SetUseDirectMedia()
	}
	result := &Runtime{
		bridge: bridge, db: db, readers: readers, store: store, network: network,
		connectionID: store.ConnectionID(), generation: hex.EncodeToString(generation),
		identityJSON: string(identity), closeDone: make(chan struct{}),
		whatsAppSource: whatsAppSource, attachments: attachments, openedSequence: openedSequence,
		avatars: avatars, databasePath: protectedPath,
		pushQuiet: pushQuietFor(network), sourcePush: newSourcePush(),
	}
	result.startPolicy()
	matrix.ObserveBridgeStatus(result.observeSourceStatus)
	result.media = newMediaReads(attachments, mediaLimits{
		fileBytes: nativeMediaMaxBytes, cacheBytes: nativeMediaCacheMaxBytes,
		concurrent: nativeMediaReadsMax, timeout: nativeMediaReadTimeoutMs * time.Millisecond,
	}, result.fetchMedia, func(handle string) { result.emitEvent("onMediaChange", handle) }, mediaLog(network))
	result.startLocalChanges()
	store.SetChangeNotifier(result.recordLocalChange)
	if whatsAppSource != nil {
		whatsAppSource.changed, whatsAppSource.reconnected = result.sourceChanged, result.sourceReconnected
		whatsAppSource.policy, whatsAppSource.lastDataAt = result.policy, result.lastDataAt
		whatsAppSource.historyStore = store
		whatsAppSource.queueDB = db
		whatsAppSource.historyCtx, result.observerCancel = context.WithCancel(context.Background())
		// A recorder build taps the source from its first event (recorder_tap.go);
		// a release build has no recorder.
		if err := whatsAppSource.armRecorder(protectedPath); err != nil {
			return nil, errors.Join(fmt.Errorf("arm the recorder: %w", err), result.Close())
		}
	}
	if err := bridge.Start(context.Background()); err != nil {
		return nil, errors.Join(fmt.Errorf("start local %s connector: %w", network, err), result.Close())
	}
	userIDs, err := bridge.DB.UserLogin.GetAllUserIDsWithLogins(context.Background())
	if err != nil {
		return nil, errors.Join(fmt.Errorf("verify local source logins: %w", err), result.Close())
	}
	for _, userID := range userIDs {
		if userID != localmatrix.OwnerID {
			return nil, errors.Join(errors.New("connector database contains a foreign local owner login"), result.Close())
		}
	}
	storedLogins, err := bridge.DB.UserLogin.GetAllForUser(context.Background(), localmatrix.OwnerID)
	if err != nil || len(storedLogins) != len(bridge.GetAllCachedUserLogins()) {
		return nil, errors.Join(errors.New("connector could not restore every protected source login"), result.Close())
	}
	if err := store.StartContextTimeIndex(context.Background()); err != nil {
		return nil, errors.Join(fmt.Errorf("start local context index: %w", err), result.Close())
	}
	result.sweepAvatarsAtOpen()
	return result, nil
}

func (runtime *Runtime) Identity() string {
	return runtime.identityJSON
}

func (runtime *Runtime) requireLinkedAccount(ctx context.Context, accountID string) error {
	login, err := runtime.bridge.GetExistingUserLoginByID(ctx, networkid.UserLoginID(accountID))
	if err != nil {
		return fmt.Errorf("verify linked source account: %w", err)
	}
	if login == nil || login.User == nil || login.User.MXID != localmatrix.OwnerID || login.Client == nil {
		return errors.New("source account is not linked to this local owner")
	}
	return nil
}

func projectLocalEvent(network, connectionID, generation string, row localmatrix.LocalMessage) pageEvent {
	partID := row.PartID
	chat := chatRef{network, row.AccountID, row.PortalID}
	item := pageEvent{
		Version: 1, Sequence: strconv.FormatInt(row.Sequence, 10),
		EventID: row.EventID, ConnectionID: connectionID, Generation: generation,
		Source: sourceRef{Chat: chat, MessageID: row.MessageID, PartID: &partID},
	}
	if row.ObservedAt != nil {
		item.ObservedAt = row.ObservedAt.UTC().Format(time.RFC3339Nano)
	}
	if row.Removed {
		item.Kind, item.Change = "message_changed", "delete"
		item.Source.PartID = nil
		return item
	}
	item.Text = &row.Text
	if row.RevisionID == "" || row.RevisionID == "0" {
		item.Kind = "message"
		item.SenderID = row.SenderID
		item.SourceTimestamp = row.SourceTime.UTC().Format(time.RFC3339Nano)
		if network == "whatsapp" && row.Network == "whatsapp" && row.OriginalMessageAt != nil {
			item.OriginalMessageAt = row.OriginalMessageAt.UTC().Format(time.RFC3339Nano)
		}
		item.MediaHandle = row.MediaHandle
		if row.ReplyToID != "" {
			item.ReplyTo = &sourceRef{Chat: chat, MessageID: row.ReplyToID, PartID: row.ReplyToPartID}
		}
	} else {
		item.Kind = "message_changed"
		item.Change = "edit"
		item.Source.RevisionID = row.RevisionID
	}
	return item
}

func (runtime *Runtime) ReadEvents(connectionID, generation, accountID, after string, limit int) (string, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || connectionID != runtime.connectionID || generation != runtime.generation {
		return "", errors.New("stale or foreign local connector handle")
	}
	if accountID == "" || limit < 1 || limit > localmatrix.MaxPageEvents {
		return "", errors.New("invalid local event page request")
	}
	cursor, err := strconv.ParseInt(after, 10, 64)
	if err != nil || cursor < 0 {
		return "", errors.New("invalid local event cursor")
	}
	if err := runtime.requireLinkedAccount(context.Background(), accountID); err != nil {
		return "", err
	}
	rows, err := runtime.store.ReadEvents(context.Background(), runtime.network, accountID, cursor, limit)
	if err != nil {
		return "", err
	}
	page := eventPage{
		Version: 1, ConnectionID: runtime.connectionID, Generation: runtime.generation,
		Events: make([]pageEvent, 0, len(rows)),
	}
	bytesUsed := 256
	for _, row := range rows {
		item := projectLocalEvent(runtime.network, runtime.connectionID, runtime.generation, row)
		encoded, err := json.Marshal(item)
		if err != nil {
			return "", err
		}
		if bytesUsed+len(encoded)+1 > maxPageBytes {
			break
		}
		page.Events = append(page.Events, item)
		page.Next = item.Sequence
		bytesUsed += len(encoded) + 1
	}
	encoded, err := json.Marshal(page)
	if err != nil || len(encoded) > maxPageBytes {
		return "", errors.New("local event page encoding exceeds bound")
	}
	return string(encoded), nil
}

func (runtime *Runtime) ReadRecentEvents(connectionID, generation, accountID, before string, limit int) (string, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || connectionID != runtime.connectionID || generation != runtime.generation {
		return "", errors.New("stale or foreign local connector handle")
	}
	if accountID == "" || limit < 1 || limit > localmatrix.MaxPageEvents {
		return "", errors.New("invalid recent local event page request")
	}
	var cursor int64
	if before != "" {
		if !recentEventCursor.MatchString(before) {
			return "", errors.New("invalid recent local event cursor")
		}
		parsed, err := strconv.ParseInt(before, 10, 64)
		if err != nil || parsed <= 0 {
			return "", errors.New("invalid recent local event cursor")
		}
		cursor = parsed
	}
	if err := runtime.requireLinkedAccount(context.Background(), accountID); err != nil {
		return "", err
	}
	rows, err := runtime.store.ReadRecentEvents(context.Background(), runtime.network, accountID, cursor, limit)
	if err != nil {
		return "", err
	}
	return encodeRecentEventPage(runtime.network, runtime.connectionID, runtime.generation, accountID, rows, limit)
}

func encodeRecentEventPage(network, connectionID, generation, accountID string, rows []localmatrix.LocalMessage, limit int) (string, error) {
	if limit < 1 || limit > localmatrix.MaxPageEvents || len(rows) > limit+1 {
		return "", errors.New("invalid recent local event rows")
	}
	page := recentEventPage{
		Version: 1, ConnectionID: connectionID, Generation: generation,
		AccountID: accountID, Events: make([]pageEvent, 0, min(limit, len(rows))),
	}
	for index, row := range rows {
		if index == limit {
			break
		}
		item := projectLocalEvent(network, connectionID, generation, row)
		candidate := page
		candidate.Events = append(page.Events, item)
		if index+1 < len(rows) {
			candidate.NextOlderThan = item.Sequence
		} else {
			candidate.NextOlderThan = ""
		}
		encoded, err := json.Marshal(candidate)
		if err != nil {
			return "", errors.New("recent local event page encoding failed")
		}
		if len(encoded) > maxPageBytes {
			if len(page.Events) == 0 {
				return "", errors.New("recent local event exceeds page bound")
			}
			break
		}
		page = candidate
	}
	encoded, err := json.Marshal(page)
	if err != nil || len(encoded) > maxPageBytes {
		return "", errors.New("recent local event page encoding exceeds bound")
	}
	return string(encoded), nil
}

func (runtime *Runtime) ListLinkedAccounts(connectionID, generation, afterAccountID string, limit int) (string, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || connectionID != runtime.connectionID || generation != runtime.generation {
		return "", errors.New("stale or foreign local connector handle")
	}
	if limit < 1 || limit > 100 || len(afterAccountID) > 256 {
		return "", errors.New("invalid linked account page request")
	}
	ctx := context.Background()
	bridgeID := localmatrix.BridgeID(runtime.network)
	var foreignID string
	err := runtime.db.QueryRowContext(ctx, `
		SELECT id FROM user_login WHERE bridge_id=? AND user_mxid!=? LIMIT 1
	`, bridgeID, localmatrix.OwnerID).Scan(&foreignID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("verify local account owner: %w", err)
	}
	if err == nil {
		return "", errors.New("connector database contains a foreign local owner login")
	}
	rows, err := runtime.db.QueryContext(ctx, `
		SELECT id FROM user_login
		WHERE bridge_id=? AND user_mxid=? AND id>?
		ORDER BY id LIMIT ?
	`, bridgeID, localmatrix.OwnerID, afterAccountID, limit+1)
	if err != nil {
		return "", fmt.Errorf("list linked source accounts: %w", err)
	}
	ids := make([]string, 0, limit+1)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return "", fmt.Errorf("scan linked source account: %w", err)
		}
		ids = append(ids, id)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return "", fmt.Errorf("iterate linked source accounts: %w", err)
	}
	page := linkedAccountPage{
		Version: 1, Network: runtime.network,
		ConnectionID: runtime.connectionID, Generation: runtime.generation,
		Accounts: make([]linkedAccount, 0, min(len(ids), limit)),
	}
	for _, accountID := range ids[:min(len(ids), limit)] {
		if accountID == "" || len(accountID) > 256 {
			return "", errors.New("stored source account ID is invalid")
		}
		login := runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(accountID))
		if login == nil || login.ID != networkid.UserLoginID(accountID) ||
			login.Bridge != runtime.bridge || login.BridgeID != bridgeID ||
			login.UserMXID != localmatrix.OwnerID || login.User == nil ||
			login.User.MXID != localmatrix.OwnerID || login.Client == nil {
			return "", errors.New("stored source account was not restored for local owner")
		}
		page.Accounts = append(page.Accounts, linkedAccount{AccountID: accountID})
	}
	if len(ids) > limit {
		page.NextAfterAccountID = page.Accounts[len(page.Accounts)-1].AccountID
	}
	encoded, err := json.Marshal(page)
	if err != nil || len(encoded) > maxPageBytes {
		return "", errors.New("linked source account page encoding exceeds bound")
	}
	return string(encoded), nil
}

// errWhatsAppRelinkRequiresReview refuses a second pairing over an account, or
// over what a removed one left. The app finds it by this text and tells the
// person to unlink first (whatsapp-pairing-steps.ts, isRelinkRefusal).
var errWhatsAppRelinkRequiresReview = errors.New("WhatsApp account relinking requires review")

func (runtime *Runtime) StartWhatsAppPhoneLogin(connectionID, generation string) (string, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || runtime.network != "whatsapp" || connectionID != runtime.connectionID || generation != runtime.generation {
		return "", errors.New("stale or foreign WhatsApp connector handle")
	}
	if runtime.attempt != nil {
		return "", errors.New("WhatsApp login attempt is already active")
	}
	if len(runtime.bridge.GetAllCachedUserLogins()) != 0 {
		return "", errWhatsAppRelinkRequiresReview
	}
	var priorSource bool
	err := runtime.db.QueryRowContext(context.Background(), `SELECT
		EXISTS (SELECT 1 FROM user_login WHERE bridge_id=? LIMIT 1) OR
		EXISTS (SELECT 1 FROM portal WHERE bridge_id=? LIMIT 1) OR
		EXISTS (SELECT 1 FROM message WHERE bridge_id=? LIMIT 1) OR
		EXISTS (SELECT 1 FROM ghost WHERE bridge_id=? LIMIT 1) OR
		EXISTS (SELECT 1 FROM local_account_lineage WHERE network='whatsapp' LIMIT 1) OR
		EXISTS (SELECT 1 FROM local_event WHERE network='whatsapp' LIMIT 1) OR
		EXISTS (SELECT 1 FROM local_message_removal WHERE network='whatsapp' LIMIT 1) OR
		EXISTS (SELECT 1 FROM local_history_checkpoint WHERE network='whatsapp' LIMIT 1) OR
		EXISTS (SELECT 1 FROM local_send_outbox WHERE network='whatsapp' LIMIT 1)`,
		runtime.bridge.ID, runtime.bridge.ID, runtime.bridge.ID, runtime.bridge.ID).Scan(&priorSource)
	if err != nil {
		return "", fmt.Errorf("verify fresh WhatsApp pairing: %w", err)
	} else if priorSource {
		return "", errWhatsAppRelinkRequiresReview
	}
	id := make([]byte, 24)
	if _, err := rand.Read(id); err != nil {
		return "", err
	}
	status := loginStatus{Version: 1, AttemptID: hex.EncodeToString(id), Status: "starting"}
	encoded, err := json.Marshal(status)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithCancel(context.Background())
	attempt := &whatsAppLoginAttempt{
		id: status.AttemptID, ctx: ctx, cancel: cancel,
		phoneNumber: make(chan string, 1), updated: make(chan struct{}, 1), done: make(chan struct{}),
		latest: status, statusVersion: 1, deliveredVersion: 1,
	}
	runtime.attempt = attempt
	go runtime.runWhatsAppLogin(ctx, attempt)
	return string(encoded), nil
}

func (runtime *Runtime) publishWhatsAppStatus(attempt *whatsAppLoginAttempt, status loginStatus) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || runtime.attempt != attempt || attempt.ctx.Err() != nil {
		return
	}
	attempt.latest = status
	attempt.statusVersion++
	select {
	case attempt.updated <- struct{}{}:
	default:
	}
}

func (runtime *Runtime) runWhatsAppLogin(ctx context.Context, attempt *whatsAppLoginAttempt) {
	defer close(attempt.done)
	budgets := runtime.pairingBudgets()
	fail := func(code string) {
		runtime.publishWhatsAppStatus(attempt, loginStatus{Version: 1, AttemptID: attempt.id, Status: "failed", Code: code})
	}
	// A step that did not get through fails the attempt: with the connector's
	// own reason, or, when it ran out of time, with source_no_answer.
	stepFailed := func(step context.Context, err error, code string) {
		if ranOut(step, err) {
			code = "source_no_answer"
		}
		fail(code)
	}
	prepare, endPrepare := loginStep(ctx, budgets.prepare)
	defer endPrepare()
	owner, err := runtime.bridge.GetUserByMXID(prepare, localmatrix.OwnerID)
	if err != nil || owner == nil || !owner.Permissions.Login {
		stepFailed(prepare, err, "source_login_failed")
		return
	}
	process, err := runtime.bridge.Network.CreateLogin(prepare, owner, wa.LoginFlowIDPhone)
	if err != nil || process == nil {
		stepFailed(prepare, err, "source_login_failed")
		return
	}
	defer process.Cancel()
	waiter, ok := process.(bridgev2.LoginProcessDisplayAndWait)
	if !ok {
		fail("unsupported_auth_step")
		return
	}
	inputter, ok := process.(bridgev2.LoginProcessUserInput)
	if !ok {
		fail("unsupported_auth_step")
		return
	}
	if ctx.Err() != nil {
		return
	}
	step, err := process.Start(prepare)
	endPrepare()
	if ctx.Err() != nil {
		return
	}
	if err != nil || step == nil {
		stepFailed(prepare, err, "source_login_failed")
		return
	}
	if step.Type != bridgev2.LoginStepTypeUserInput || step.StepID != wa.LoginStepIDPhoneNumber || step.UserInputParams == nil || len(step.UserInputParams.Fields) != 1 || step.UserInputParams.Fields[0].ID != "phone_number" || step.UserInputParams.Fields[0].Type != bridgev2.LoginInputFieldTypePhoneNumber {
		fail("unsupported_auth_step")
		return
	}
	runtime.publishWhatsAppStatus(attempt, loginStatus{Version: 1, AttemptID: attempt.id, Status: "phone_number_required"})
	phoneNumber, ok := awaitWhatsAppNumber(ctx, attempt, budgets.number)
	if !ok {
		// A cancelled attempt publishes nothing; one the app never sent a number to did not get an answer.
		fail("source_no_answer")
		return
	}
	request, endRequest := loginStep(ctx, budgets.codeRequest)
	defer endRequest()
	step, err = inputter.SubmitUserInput(request, map[string]string{"phone_number": phoneNumber})
	phoneNumber = ""
	endRequest()
	if ctx.Err() != nil {
		return
	}
	if err != nil || step == nil {
		if code, known := whatsAppFailureCode(err, true); known && !ranOut(request, err) {
			fail(code)
		} else {
			stepFailed(request, err, "source_login_failed")
		}
		return
	}
	if step.Type != bridgev2.LoginStepTypeDisplayAndWait || step.StepID != wa.LoginStepIDCode || step.DisplayAndWaitParams == nil || step.DisplayAndWaitParams.Type != bridgev2.LoginDisplayTypeCode || !whatsappPairingCode.MatchString(step.DisplayAndWaitParams.Data) {
		fail("unsupported_auth_step")
		return
	}
	runtime.publishWhatsAppStatus(attempt, loginStatus{Version: 1, AttemptID: attempt.id, Status: "pairing_code_ready", PairingCode: step.DisplayAndWaitParams.Data})
	link, endLink := loginStep(ctx, budgets.link)
	defer endLink()
	step, err = waiter.Wait(link)
	if ctx.Err() != nil {
		return
	}
	if err != nil || step == nil {
		// The code ran out of time (the app's countdown, ours, or the source
		// closing the login): the code expired.
		if code, known := whatsAppFailureCode(err, false); known {
			fail(code)
		} else if ranOut(link, err) {
			fail("source_timeout")
		} else {
			fail("source_login_failed")
		}
		return
	}
	if step.Type != bridgev2.LoginStepTypeComplete {
		fail("unsupported_auth_step")
		return
	}
	if step.CompleteParams == nil || step.CompleteParams.UserLogin == nil {
		fail("source_login_failed")
		return
	}
	login := step.CompleteParams.UserLogin
	if login.UserLogin == nil || login.User == nil || login.User.User == nil ||
		step.CompleteParams.UserLoginID == "" || step.CompleteParams.UserLoginID != login.ID ||
		login.Bridge != runtime.bridge || login.BridgeID != runtime.bridge.ID ||
		login.User.Bridge != runtime.bridge || login.User.BridgeID != runtime.bridge.ID ||
		login.UserMXID != localmatrix.OwnerID || login.User.MXID != localmatrix.OwnerID || login.Client == nil {
		fail("source_login_failed")
		return
	}
	runtime.mu.Lock()
	active := !runtime.closed && runtime.attempt == attempt && ctx.Err() == nil
	runtime.mu.Unlock()
	if !active {
		return
	}
	// The attempt context, not the mutex, settles a race with Cancel or Close:
	// the store checks it last thing before it commits, so a cancel that lands
	// first rolls the marker back. A cancel after that check leaves the marker
	// as history (plan 027) and only suppresses the linked status.
	_, lineageErr := runtime.store.RecordFirstWhatsAppLineage(ctx, string(runtime.bridge.ID), string(login.ID), attempt.id)
	if ctx.Err() != nil {
		return
	}
	if lineageErr != nil {
		runtime.bridge.Log.Warn().Msg("WhatsApp observation lineage unavailable")
	}
	runtime.publishWhatsAppStatus(attempt, loginStatus{Version: 1, AttemptID: attempt.id, Status: "linked", AccountID: string(login.ID)})
}

func (runtime *Runtime) SubmitWhatsAppPhoneNumber(connectionID, generation, attemptID, phoneNumber string) error {
	if !internationalPhoneNumber.MatchString(phoneNumber) {
		return errors.New("WhatsApp phone number must use international format")
	}
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || runtime.network != "whatsapp" || connectionID != runtime.connectionID || generation != runtime.generation || runtime.attempt == nil || runtime.attempt.id != attemptID || runtime.attempt.ctx.Err() != nil {
		return errors.New("stale or foreign WhatsApp login attempt")
	}
	attempt := runtime.attempt
	if attempt.latest.Status != "phone_number_required" || attempt.inputSubmitted {
		return errors.New("WhatsApp login is not awaiting a phone number")
	}
	attempt.inputSubmitted = true
	attempt.phoneNumber <- phoneNumber
	return nil
}

func (runtime *Runtime) NextWhatsAppPhoneLoginStep(connectionID, generation, attemptID string) (string, error) {
	runtime.mu.Lock()
	if runtime.closed || runtime.network != "whatsapp" || connectionID != runtime.connectionID || generation != runtime.generation || runtime.attempt == nil || runtime.attempt.id != attemptID || runtime.attempt.ctx.Err() != nil {
		runtime.mu.Unlock()
		return "", errors.New("stale or foreign WhatsApp login attempt")
	}
	attempt := runtime.attempt
	if attempt.nextPending {
		runtime.mu.Unlock()
		return "", errors.New("WhatsApp login step is already pending")
	}
	attempt.nextPending = true
	for {
		if runtime.closed || runtime.attempt != attempt || attempt.ctx.Err() != nil {
			attempt.nextPending = false
			runtime.mu.Unlock()
			return "", errors.New("stale or foreign WhatsApp login attempt")
		}
		if attempt.statusVersion > attempt.deliveredVersion {
			status := attempt.latest
			if status.Status == "linked" || status.Status == "failed" {
				runtime.mu.Unlock()
				<-attempt.done
				runtime.mu.Lock()
				if runtime.closed || runtime.attempt != attempt || attempt.ctx.Err() != nil {
					attempt.nextPending = false
					runtime.mu.Unlock()
					return "", errors.New("stale or foreign WhatsApp login attempt")
				}
				runtime.attempt = nil
			}
			attempt.deliveredVersion = attempt.statusVersion
			attempt.nextPending = false
			runtime.mu.Unlock()
			encoded, err := json.Marshal(status)
			if err != nil {
				return "", err
			}
			return string(encoded), nil
		}
		updated := attempt.updated
		done := attempt.done
		runtime.mu.Unlock()
		select {
		case <-updated:
		case <-done:
		}
		runtime.mu.Lock()
		if attempt.statusVersion == attempt.deliveredVersion {
			select {
			case <-done:
				attempt.nextPending = false
				if runtime.attempt == attempt {
					runtime.attempt = nil
				}
				runtime.mu.Unlock()
				return "", errors.New("WhatsApp login attempt finished without a step")
			default:
			}
		}
	}
}

func (runtime *Runtime) CancelWhatsAppPhoneLogin(connectionID, generation, attemptID string) error {
	runtime.mu.Lock()
	if runtime.closed || runtime.network != "whatsapp" || connectionID != runtime.connectionID || generation != runtime.generation || runtime.attempt == nil || runtime.attempt.id != attemptID {
		runtime.mu.Unlock()
		return errors.New("stale or foreign WhatsApp login attempt")
	}
	attempt := runtime.attempt
	attempt.cancel()
	runtime.mu.Unlock()
	<-attempt.done
	runtime.mu.Lock()
	if runtime.attempt == attempt {
		runtime.attempt = nil
	}
	runtime.mu.Unlock()
	return nil
}

func (runtime *Runtime) Close() error {
	return runtime.closeWithin(5 * time.Second)
}

// closeWithin closes the connector and waits up to wait for it to finish.
func (runtime *Runtime) closeWithin(wait time.Duration) error {
	runtime.StopSync()
	runtime.mu.Lock()
	if !runtime.closed {
		runtime.closed = true
		erase := runtime.eraseOnClose
		runtime.readsClosed.Store(true)
		attempt := runtime.attempt
		if attempt != nil {
			attempt.cancel()
		}
		for _, cancel := range runtime.sendOps {
			cancel()
		}
		for _, cancel := range runtime.metaSendOps {
			cancel()
		}
		metaAttempt := runtime.metaAttempt
		if metaAttempt != nil {
			metaAttempt.cancel()
		}
		runtime.metaAttempt = nil
		if runtime.observerCancel != nil {
			runtime.observerCancel()
		}
		runtime.sourcePush.cancel()
		runtime.policyCancel()
		go func() {
			runtime.store.SetChangeNotifier(nil)
			runtime.stopLocalChanges()
			runtime.sendActive.Wait()
			if attempt != nil {
				<-attempt.done
				runtime.mu.Lock()
				if runtime.attempt == attempt {
					runtime.attempt = nil
				}
				runtime.mu.Unlock()
			}
			if metaAttempt != nil {
				<-metaAttempt.done
			}
			if runtime.whatsAppSource != nil {
				runtime.whatsAppSource.closeWhatsAppHistoryObservers()
			}
			runtime.media.close()
			indexErr := runtime.store.CloseContextTimeIndex()
			var last *sql.Conn
			var pinErr error
			if erase {
				last, pinErr = runtime.pinDatabase()
			}
			runtime.bridge.StopWithTimeout(5 * time.Second)
			var recorderErr error
			if runtime.whatsAppSource != nil {
				recorderErr = runtime.whatsAppSource.closeRecorder()
			}
			err := errors.Join(indexErr, recorderErr, runtime.readers.Close(), runtime.db.Close())
			if erase {
				err = errors.Join(err, runtime.eraseData(last, pinErr))
			}
			runtime.mu.Lock()
			runtime.closeErr = err
			close(runtime.closeDone)
			runtime.mu.Unlock()
		}()
	}
	done := runtime.closeDone
	runtime.mu.Unlock()
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-done:
		runtime.mu.Lock()
		err := runtime.closeErr
		runtime.mu.Unlock()
		return err
	case <-timer.C:
		return errors.New("connector close pending drain")
	}
}

// Native registries retain closing ownership until this exact finalizer completes.
func (runtime *Runtime) CloseComplete() bool {
	select {
	case <-runtime.closeDone:
		return true
	default:
		return false
	}
}
