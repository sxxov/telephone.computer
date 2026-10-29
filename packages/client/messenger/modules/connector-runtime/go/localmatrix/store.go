package localmatrix

import (
	"context"
	"crypto/rand"
	"database/sql"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"go.mau.fi/util/dbutil"
)

//go:embed upgrades/*.sql
var localUpgradeFiles embed.FS

var localUpgrades = dbutil.BuildUpgradeTable().WithFSPath(
	sqlUpgradeFiles{FS: localUpgradeFiles, hidden: readModelUpgradeFile},
	"upgrades",
).With(readModelUpgrade).Finish()

const MaxPageEvents = 100

// MaxTextRunes and MaxTextBytes bound a stored or sent message's text: WhatsApp's own longest message, 65,536
// characters, at up to four bytes each. No real message is refused (C150); the limit is the source's, not the app's.
// The characters bound a page of messages to what one native response holds (a character is at most six bytes of
// JSON), the bytes bound what the database keeps.
const (
	MaxTextRunes = 65_536
	MaxTextBytes = 262_144
)
const MaxSendIDBytes = 256

// MaxSendNameBytes bounds a sent file's name in bytes (the contract's 255
// characters at up to 4 bytes each, rounded up).
const MaxSendNameBytes = 1024
const MaxHistoryPageMessages = 100
const MaxHistoryPageParts = 400
const MaxHistoryExpectationBytes = 65_536

type HistoryRequest struct {
	Network            string
	AccountID          string
	PortalID           string
	RequestID          string
	ExpectedCheckpoint int64
	MaxMessages        int
}

type HistoryExpectedPart struct {
	PartID     string `json:"partId"`
	DontBridge bool   `json:"dontBridge"`
}

type HistoryExpectedMessage struct {
	MessageID string                `json:"messageId"`
	Parts     []HistoryExpectedPart `json:"parts"`
}

type HistoryPageExpectation struct {
	SourceCursor string                   `json:"sourceCursor"`
	NextCursor   string                   `json:"nextCursor"`
	HasMore      bool                     `json:"hasMore"`
	Messages     []HistoryExpectedMessage `json:"messages"`
}

type HistoryPartObservationStatus string

const (
	HistoryPartMissingMapping  HistoryPartObservationStatus = "missing_mapping"
	HistoryPartMissingEvent    HistoryPartObservationStatus = "missing_local_event"
	HistoryPartSent            HistoryPartObservationStatus = "mapped_local_event"
	HistoryPartMappedSkip      HistoryPartObservationStatus = "mapped_skip"
	HistoryPartUnexpectedEvent HistoryPartObservationStatus = "unexpected_local_event"
)

type HistoryPartObservation struct {
	MessageID string
	PartID    string
	Status    HistoryPartObservationStatus
}

type HistoryPageObservation struct {
	Parts              []HistoryPartObservation
	ZeroPartMessageIDs []string
}

type HistoryRequestStatus string

const (
	HistoryIdle             HistoryRequestStatus = "idle"
	HistoryQueued           HistoryRequestStatus = "queued"
	HistoryRunning          HistoryRequestStatus = "running"
	HistoryWaitingForSource HistoryRequestStatus = "waiting_for_source"
	HistoryCancelled        HistoryRequestStatus = "cancelled"
	HistoryInterrupted      HistoryRequestStatus = "interrupted"
	HistoryFailed           HistoryRequestStatus = "failed"
)

type HistoryAvailability string

const HistoryUnknown HistoryAvailability = "unknown"

type HistoryState struct {
	CheckpointGeneration int64
	RequestID            string
	Status               HistoryRequestStatus
	Availability         HistoryAvailability
}

var (
	ErrHistoryRequestConflict     = errors.New("history request ID conflicts with persisted payload")
	ErrHistoryCheckpointConflict  = errors.New("history checkpoint changed before request claim")
	ErrHistoryRequestActive       = errors.New("another history request is active for this chat")
	ErrHistoryRequestMissing      = errors.New("history request does not exist in this account and chat")
	ErrHistoryRequestTransition   = errors.New("history request state changed or transition is illegal")
	ErrHistoryExpectationConflict = errors.New("history page expectation conflicts with persisted payload")
	ErrHistoryExpectationMissing  = errors.New("history page expectation has not been recorded")
)

type SendCommand struct {
	Network   string
	AccountID string
	CommandID string
	PortalID  string
	// Text is the message, or an attachment's caption.
	Text             string
	ReplyToMessageID string
	ReplyToPartID    *string
	// Attachment is the file or place the command sends beside its text.
	Attachment *SendAttachment `json:",omitempty"`
}

// SendAttachment describes what a send carries (M8). The file's bytes are
// never saved with the command: they are read from the app's file once, when
// the command is first dispatched.
type SendAttachment struct {
	Kind string // image, video, audio, file or location
	Name string // the file's name; empty for a location
	Mime string
	Size int64
	// LatitudeE6 and LongitudeE6 are a location's coordinates in millionths of a degree.
	LatitudeE6  int64
	LongitudeE6 int64
}

// SendStatus describes dispatch evidence, not recipient delivery.
type SendStatus string

const (
	SendQueued SendStatus = "queued"
	// SendSourceConfirmed means the source connector accepted the command.
	SendSourceConfirmed  SendStatus = "source_confirmed"
	SendRetryableFailure SendStatus = "retryable_failure"
	SendPermanentFailure SendStatus = "permanent_failure"
	SendOutcomeUnknown   SendStatus = "outcome_unknown"
)

type SendOutboxRecord struct {
	Command             SendCommand
	SourceTransactionID string
	EventID             string
	Status              SendStatus
	Sequence            int64
	CreatedAt           string
	DispatchStarted     bool
	LinkEpoch           *string
	EchoEventID         *string
}

type InboundMessage struct {
	Network           string
	AccountID         string
	PortalID          string
	ReceiverID        string
	MessageID         string
	PartID            string
	RevisionID        string
	SenderID          string
	SourceTime        time.Time
	OriginalMessageAt *time.Time
	Text              string
	ReplyToID         string
	ReplyToPartID     *string
	MediaHandle       string
	MediaKind         string // image, sticker, video, audio, voice or file; empty without media
	MediaName         string // the file name the source gave; empty when none
	MediaSize         int64  // bytes the source declared; 0 when unknown
	MediaDurationMs   int64  // playing time; 0 when none
	SourceEvidence    *SourceEditEvidence
	ownSendProof      *ownSendProof
}

type LocalMessage struct {
	Sequence   int64
	EventID    string
	ObservedAt *time.Time
	Removed    bool
	InboundMessage
}

type InboundRemoval struct {
	Network       string
	AccountID     string
	PortalID      string
	ReceiverID    string
	MessageID     string
	PartID        string
	MappedEventID string
}

var ErrMessageRemoved = errors.New("source message was removed on this linked account")

type Store struct {
	db                 *sql.DB
	connectionID       string
	contextIndexMu     sync.Mutex
	contextIndexCancel context.CancelFunc
	contextIndexDone   chan struct{}
	contextIndexClosed bool
	contextIndexError  error
	changeMu           sync.RWMutex
	changed            func(LocalChange)
}

// LocalChange names the chat a committed write touched and, for an
// observation, its sequence. It never carries content.
type LocalChange struct {
	ChatKey  string
	Sequence int64
}

// The callback must only enqueue a nonblocking, content-free hint.
func (store *Store) SetChangeNotifier(changed func(LocalChange)) {
	store.changeMu.Lock()
	store.changed = changed
	store.changeMu.Unlock()
}

func (store *Store) notifyChange(change LocalChange) {
	store.changeMu.RLock()
	defer store.changeMu.RUnlock()
	if store.changed != nil {
		store.changed(change)
	}
}

// localRoomID is the deterministic room ID of one account-local chat.
func localRoomID(network, portalID, receiverID string) string {
	return "!" + deterministicID(network, portalID, receiverID) + ":" + ServerName
}

// registerChat records the chat key of a chat that has a local event, so the
// read model can page chats and resolve a chat key without hashing.
func registerChat(ctx context.Context, txn *sql.Tx, network, accountID, portalID, receiverID string) (string, error) {
	chatKey := ChatKey(network, accountID, portalID)
	_, err := txn.ExecContext(ctx, `INSERT OR IGNORE INTO local_chat(chat_key,network,account_id,portal_id,receiver_id,room_id)
		VALUES (?,?,?,?,?,?)`, chatKey, network, accountID, portalID, receiverID, localRoomID(network, portalID, receiverID))
	return chatKey, err
}

type contextTimeIndexRecord struct {
	sequence                                 int64
	network, accountID, portalID, receiverID string
	order                                    *string
}

func contextTimeOrder(instant time.Time) (string, bool) {
	utc := instant.UTC()
	if utc.Year() < 1 || utc.Year() > 9999 {
		return "", false
	}
	return utc.Format("2006-01-02T15:04:05.000000000Z"), true
}

func persistContextTimeIndex(ctx context.Context, txn *sql.Tx, record contextTimeIndexRecord) error {
	if record.sequence <= 0 || (record.network != "whatsapp" && record.network != "instagram" && record.network != "facebook_messenger") ||
		!validContextString(record.accountID, false) || !validContextString(record.portalID, false) || record.receiverID != record.accountID {
		return ErrLocalContext
	}
	valid := 0
	if record.order != nil {
		valid = 1
	}
	_, err := txn.ExecContext(ctx, `INSERT OR IGNORE INTO local_context_time_index
 (sequence,network,account_id,portal_id,receiver_id,source_time_order,valid) VALUES (?,?,?,?,?,?,?)`,
		record.sequence, record.network, record.accountID, record.portalID, record.receiverID, record.order, valid)
	if err != nil {
		return err
	}
	var network, accountID, portalID, receiverID sql.NullString
	var order sql.NullString
	var savedValid int
	err = txn.QueryRowContext(ctx, `SELECT
 CASE WHEN typeof(network)='text' AND length(CAST(network AS BLOB))<=256 THEN network END,
 CASE WHEN typeof(account_id)='text' AND length(CAST(account_id AS BLOB))<=256 THEN account_id END,
 CASE WHEN typeof(portal_id)='text' AND length(CAST(portal_id AS BLOB))<=256 THEN portal_id END,
 CASE WHEN typeof(receiver_id)='text' AND length(CAST(receiver_id AS BLOB))<=256 THEN receiver_id END,
 CASE WHEN typeof(source_time_order)='text' AND length(CAST(source_time_order AS BLOB))=30 THEN source_time_order END,valid
 FROM local_context_time_index WHERE sequence=?`, record.sequence).Scan(&network, &accountID, &portalID, &receiverID, &order, &savedValid)
	if err != nil {
		return err
	}
	if !network.Valid || network.String != record.network || !accountID.Valid || accountID.String != record.accountID ||
		!portalID.Valid || portalID.String != record.portalID || !receiverID.Valid || receiverID.String != record.receiverID ||
		savedValid != valid || order.Valid != (record.order != nil) || (order.Valid && order.String != *record.order) {
		return ErrLocalContext
	}
	return nil
}

func (store *Store) StartContextTimeIndex(ctx context.Context) error {
	store.contextIndexMu.Lock()
	defer store.contextIndexMu.Unlock()
	if store.contextIndexClosed {
		return errors.New("local context index closed")
	}
	if store.contextIndexDone != nil {
		return store.contextIndexError
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	owned, cancel := context.WithCancel(ctx)
	store.contextIndexCancel = cancel
	store.contextIndexDone = make(chan struct{})
	go func() {
		err := store.runContextTimeIndex(owned)
		store.contextIndexMu.Lock()
		if err != nil && !errors.Is(err, context.Canceled) {
			store.contextIndexError = err
		}
		close(store.contextIndexDone)
		store.contextIndexMu.Unlock()
	}()
	return nil
}

func (store *Store) CloseContextTimeIndex() error {
	store.contextIndexMu.Lock()
	store.contextIndexClosed = true
	if store.contextIndexCancel != nil {
		store.contextIndexCancel()
	}
	done := store.contextIndexDone
	store.contextIndexMu.Unlock()
	if done != nil {
		<-done
	}
	store.contextIndexMu.Lock()
	defer store.contextIndexMu.Unlock()
	return store.contextIndexError
}

// runContextTimeIndex completes each derived index over rows written before
// its upgrade: the context time index, then the message search index.
func (store *Store) runContextTimeIndex(ctx context.Context) error {
	return runBackfills(ctx, store.contextTimeIndexBatch, store.searchIndexBatch)
}

// runBackfills runs each backfill to completion, one bounded batch at a time,
// yielding between batches.
func runBackfills(ctx context.Context, backfills ...func(context.Context) (bool, error)) error {
	for _, batch := range backfills {
		for {
			if err := ctx.Err(); err != nil {
				return err
			}
			complete, err := batch(ctx)
			// A cancel can end the batch's transaction before its next
			// statement, which then fails with sql.ErrTxDone instead.
			if cancelled := ctx.Err(); err != nil && cancelled != nil {
				return errors.Join(cancelled, err)
			}
			if err != nil {
				return err
			}
			if complete {
				break
			}
			runtime.Gosched()
		}
	}
	return nil
}

func (store *Store) contextTimeIndexBatch(parent context.Context) (bool, error) {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer txn.Rollback()
	var target, cursor int64
	if err := txn.QueryRowContext(ctx, `SELECT target_sequence,cursor_sequence FROM local_context_time_index_progress WHERE id=1`).Scan(&target, &cursor); err != nil {
		return false, err
	}
	if cursor < 0 || target < cursor {
		return false, ErrLocalContext
	}
	if cursor == target {
		return true, txn.Commit()
	}
	rows, err := txn.QueryContext(ctx, `SELECT sequence,
 CASE WHEN typeof(network)='text' AND length(CAST(network AS BLOB)) BETWEEN 1 AND 256 THEN network END,
 CASE WHEN typeof(account_id)='text' AND length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256 THEN account_id END,
 CASE WHEN typeof(portal_id)='text' AND length(CAST(portal_id AS BLOB)) BETWEEN 1 AND 256 THEN portal_id END,
 CASE WHEN typeof(receiver_id)='text' AND length(CAST(receiver_id AS BLOB)) BETWEEN 1 AND 256 THEN receiver_id END,
 CASE WHEN typeof(source_time)='text' AND length(CAST(source_time AS BLOB)) BETWEEN 1 AND 64 THEN source_time END
 FROM local_event WHERE sequence>? AND sequence<=? ORDER BY sequence LIMIT 100`, cursor, target)
	if err != nil {
		return false, err
	}
	records := make([]contextTimeIndexRecord, 0, 100)
	last := cursor
	for rows.Next() {
		var record contextTimeIndexRecord
		var network, account, portal, receiver, sourceTime sql.NullString
		if err := rows.Scan(&record.sequence, &network, &account, &portal, &receiver, &sourceTime); err != nil {
			rows.Close()
			return false, err
		}
		if record.sequence <= last || record.sequence > target || !network.Valid || !account.Valid || !portal.Valid || !receiver.Valid ||
			!validContextString(network.String, false) || !validContextString(account.String, false) || !validContextString(portal.String, false) || receiver.String != account.String ||
			(network.String != "whatsapp" && network.String != "instagram" && network.String != "facebook_messenger") {
			rows.Close()
			return false, ErrLocalContext
		}
		record.network, record.accountID, record.portalID, record.receiverID = network.String, account.String, portal.String, receiver.String
		if sourceTime.Valid && canonicalInstant(sourceTime.String) {
			instant, _ := time.Parse(time.RFC3339Nano, sourceTime.String)
			if order, valid := contextTimeOrder(instant); valid {
				record.order = &order
			}
		}
		records = append(records, record)
		last = record.sequence
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return false, err
	}
	if err := rows.Close(); err != nil {
		return false, err
	}
	for _, record := range records {
		var removed bool
		if err := txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM local_message_removal WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=(SELECT message_id FROM local_event WHERE sequence=?))`,
			record.network, record.accountID, record.portalID, record.receiverID, record.sequence).Scan(&removed); err != nil {
			return false, err
		}
		if removed {
			if _, err := txn.ExecContext(ctx, `DELETE FROM local_context_time_index WHERE sequence=?`, record.sequence); err != nil {
				return false, err
			}
		} else if err := persistContextTimeIndex(ctx, txn, record); err != nil {
			return false, err
		}
	}
	if len(records) == 0 {
		last = target
	}
	result, err := txn.ExecContext(ctx, `UPDATE local_context_time_index_progress SET cursor_sequence=? WHERE id=1 AND target_sequence=? AND cursor_sequence=?`, last, target, cursor)
	if err != nil {
		return false, err
	}
	if count, err := result.RowsAffected(); err != nil || count != 1 {
		return false, ErrLocalContext
	}
	if err := txn.Commit(); err != nil {
		return false, err
	}
	return last == target, nil
}

func NewStore(ctx context.Context, db *sql.DB) (*Store, error) {
	if db == nil {
		return nil, errors.New("local store requires a database")
	}
	_, err := db.ExecContext(ctx, `
		CREATE TABLE IF NOT EXISTS local_event (
			sequence INTEGER PRIMARY KEY AUTOINCREMENT,
			event_id TEXT NOT NULL UNIQUE,
			network TEXT NOT NULL,
			account_id TEXT NOT NULL,
			portal_id TEXT NOT NULL,
			receiver_id TEXT NOT NULL,
			message_id TEXT NOT NULL,
			part_id TEXT NOT NULL,
			revision_id TEXT NOT NULL,
			sender_id TEXT NOT NULL,
			source_time TEXT NOT NULL,
			text TEXT NOT NULL,
			reply_to_id TEXT NOT NULL,
			reply_to_part_id TEXT,
			media_handle TEXT NOT NULL,
			UNIQUE (network, account_id, portal_id, receiver_id, message_id, part_id, revision_id)
		);
		CREATE INDEX IF NOT EXISTS local_event_account_sequence
			ON local_event(network, account_id, sequence);
		CREATE TABLE IF NOT EXISTS local_room (
			room_id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			topic TEXT NOT NULL,
			is_direct INTEGER NOT NULL,
			mute_until TEXT NOT NULL DEFAULT '',
			read_event_id TEXT NOT NULL DEFAULT '',
			unread INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE IF NOT EXISTS local_room_state (
			room_id TEXT NOT NULL REFERENCES local_room(room_id) ON DELETE CASCADE,
			event_type TEXT NOT NULL,
			state_key TEXT NOT NULL,
			event_id TEXT NOT NULL UNIQUE,
			content TEXT NOT NULL,
			source_time TEXT NOT NULL,
			PRIMARY KEY (room_id, event_type, state_key)
		);
		CREATE TABLE IF NOT EXISTS local_room_member (
			room_id TEXT NOT NULL REFERENCES local_room(room_id) ON DELETE CASCADE,
			user_id TEXT NOT NULL,
			membership TEXT NOT NULL,
			PRIMARY KEY (room_id, user_id)
		);
		CREATE TABLE IF NOT EXISTS local_room_tag (
			room_id TEXT NOT NULL REFERENCES local_room(room_id) ON DELETE CASCADE,
			tag TEXT NOT NULL,
			PRIMARY KEY (room_id, tag)
		);
		CREATE TABLE IF NOT EXISTS local_profile (
			user_id TEXT PRIMARY KEY,
			display_name TEXT NOT NULL DEFAULT '',
			avatar_uri TEXT NOT NULL DEFAULT ''
		);
		CREATE TABLE IF NOT EXISTS local_status (
			sequence INTEGER PRIMARY KEY AUTOINCREMENT,
			kind TEXT NOT NULL,
			reference_id TEXT NOT NULL,
			state TEXT NOT NULL,
			error_code TEXT NOT NULL
		);
		CREATE TABLE IF NOT EXISTS local_media (
			handle TEXT PRIMARY KEY,
			media_id BLOB,
			file_path TEXT NOT NULL DEFAULT '',
			byte_size INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE IF NOT EXISTS local_identity (
			singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
			connection_id TEXT NOT NULL UNIQUE
		);
		CREATE TABLE IF NOT EXISTS local_send_outbox (
			network TEXT NOT NULL,
			account_id TEXT NOT NULL,
			command_id TEXT NOT NULL,
			payload TEXT NOT NULL,
			source_transaction_id TEXT NOT NULL,
			event_id TEXT NOT NULL,
			status TEXT NOT NULL CHECK (status IN (
				'queued', 'source_confirmed', 'retryable_failure',
				'permanent_failure', 'outcome_unknown'
			)),
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			PRIMARY KEY (account_id, command_id),
			UNIQUE (network, account_id, source_transaction_id),
			UNIQUE (network, account_id, event_id)
		);
	`)
	if err != nil {
		return nil, fmt.Errorf("create local conversation store: %w", err)
	}
	random := make([]byte, 24)
	if _, err := rand.Read(random); err != nil {
		return nil, err
	}
	_, err = db.ExecContext(ctx, `INSERT OR IGNORE INTO local_identity(singleton, connection_id) VALUES (1, ?)`, hex.EncodeToString(random))
	if err != nil {
		return nil, fmt.Errorf("persist local connection identity: %w", err)
	}
	var connectionID string
	if err := db.QueryRowContext(ctx, `SELECT connection_id FROM local_identity WHERE singleton=1`).Scan(&connectionID); err != nil {
		return nil, fmt.Errorf("load local connection identity: %w", err)
	}
	if err := upgradeLocalSchema(ctx, db); err != nil {
		return nil, err
	}
	_, err = db.ExecContext(ctx, `
		UPDATE local_send_outbox SET status='outcome_unknown', updated_at=?
		WHERE status='queued' AND dispatch_started=1
	`, time.Now().UTC().Format(time.RFC3339Nano))
	if err != nil {
		return nil, fmt.Errorf("reconcile interrupted send attempts: %w", err)
	}
	if err := interruptHistoryRequests(ctx, db); err != nil {
		return nil, err
	}
	return &Store{db: db, connectionID: connectionID}, nil
}

func upgradeLocalSchema(ctx context.Context, db *sql.DB) error {
	wrapped, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		return fmt.Errorf("wrap local database for local schema upgrade: %w", err)
	}
	if err := wrapped.Child("local_schema_version", localUpgrades, nil).Upgrade(ctx); err != nil {
		return fmt.Errorf("upgrade local schema: %w", err)
	}
	return nil
}

func interruptHistoryRequests(ctx context.Context, db *sql.DB) error {
	now := time.Now().UTC().Format(time.RFC3339Nano)
	_, err := db.ExecContext(ctx, `
		UPDATE local_history_request SET status='interrupted', updated_at=?
		WHERE status IN ('queued', 'running', 'waiting_for_source')
	`, now)
	if err != nil {
		return fmt.Errorf("mark interrupted local history requests: %w", err)
	}
	return nil
}

func (store *Store) ClaimHistoryRequest(ctx context.Context, request HistoryRequest) (HistoryState, error) {
	if err := validateHistoryRequest(request); err != nil {
		return HistoryState{}, err
	}
	payload, err := json.Marshal(request)
	if err != nil {
		return HistoryState{}, fmt.Errorf("encode local history request: %w", err)
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return HistoryState{}, fmt.Errorf("begin local history request: %w", err)
	}
	defer txn.Rollback()
	existing, err := readHistoryRequestPayload(ctx, txn, request)
	if err == nil {
		if existing != string(payload) {
			return HistoryState{}, ErrHistoryRequestConflict
		}
		state, stateErr := readHistoryRequestState(ctx, txn, request.Network, request.AccountID, request.PortalID, request.RequestID)
		if stateErr != nil {
			return HistoryState{}, stateErr
		}
		if err := txn.Commit(); err != nil {
			return HistoryState{}, fmt.Errorf("commit history request replay: %w", err)
		}
		return state, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return HistoryState{}, fmt.Errorf("read local history request: %w", err)
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	_, err = txn.ExecContext(ctx, `
		INSERT OR IGNORE INTO local_history_checkpoint (
			network, account_id, portal_id, checkpoint_generation, source_cursor,
			source_anchor, availability, updated_at
		) VALUES (?, ?, ?, 0, NULL, NULL, 'unknown', ?)
	`, request.Network, request.AccountID, request.PortalID, now)
	if err != nil {
		return HistoryState{}, fmt.Errorf("initialize local history checkpoint: %w", err)
	}
	state, err := readHistoryState(ctx, txn, request.Network, request.AccountID, request.PortalID)
	if err != nil {
		return HistoryState{}, err
	}
	if state.CheckpointGeneration != request.ExpectedCheckpoint {
		return HistoryState{}, ErrHistoryCheckpointConflict
	}
	var activeRequestID string
	err = txn.QueryRowContext(ctx, `
		SELECT request_id FROM local_history_request
		WHERE network=? AND account_id=? AND portal_id=?
			AND status IN ('queued', 'running', 'waiting_for_source')
		LIMIT 1
	`, request.Network, request.AccountID, request.PortalID).Scan(&activeRequestID)
	if err == nil {
		return HistoryState{}, ErrHistoryRequestActive
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return HistoryState{}, fmt.Errorf("check active local history request: %w", err)
	}
	_, err = txn.ExecContext(ctx, `
		INSERT INTO local_history_request (
			network, account_id, portal_id, request_id, payload,
			expected_checkpoint, max_messages, status, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
	`, request.Network, request.AccountID, request.PortalID, request.RequestID,
		string(payload), request.ExpectedCheckpoint, request.MaxMessages, now, now)
	if err != nil {
		return HistoryState{}, fmt.Errorf("persist local history request: %w", err)
	}
	state.RequestID = request.RequestID
	state.Status = HistoryQueued
	if err := txn.Commit(); err != nil {
		return HistoryState{}, fmt.Errorf("commit local history request: %w", err)
	}
	return state, nil
}

func validateHistoryRequest(request HistoryRequest) error {
	if request.Network != "whatsapp" && request.Network != "instagram" && request.Network != "facebook_messenger" {
		return errors.New("history request has unsupported network")
	}
	for _, id := range []string{request.AccountID, request.PortalID, request.RequestID} {
		if !validSendID(id) {
			return errors.New("history request has invalid source identity")
		}
	}
	if request.ExpectedCheckpoint < 0 || request.MaxMessages < 1 || request.MaxMessages > MaxHistoryPageMessages {
		return errors.New("history request exceeds its checkpoint or page bound")
	}
	return nil
}

func (store *Store) RecordHistoryPageExpectation(ctx context.Context, request HistoryRequest, expected HistoryPageExpectation) error {
	if err := validateHistoryRequest(request); err != nil {
		return err
	}
	if len(expected.SourceCursor) > 4096 || len(expected.NextCursor) > 4096 ||
		strings.ContainsRune(expected.SourceCursor, '\x00') || strings.ContainsRune(expected.NextCursor, '\x00') ||
		len(expected.Messages) > request.MaxMessages {
		return errors.New("history page expectation exceeds its source or message bound")
	}
	snapshot := HistoryPageExpectation{
		SourceCursor: expected.SourceCursor,
		NextCursor:   expected.NextCursor,
		HasMore:      expected.HasMore,
		Messages:     make([]HistoryExpectedMessage, len(expected.Messages)),
	}
	messages := make(map[string]struct{}, len(expected.Messages))
	partCount := 0
	for index, message := range expected.Messages {
		if !validSendID(message.MessageID) {
			return errors.New("history expectation has invalid source message identity")
		}
		if _, duplicate := messages[message.MessageID]; duplicate {
			return errors.New("history expectation repeats a source message")
		}
		messages[message.MessageID] = struct{}{}
		partCount += len(message.Parts)
		if partCount > MaxHistoryPageParts {
			return errors.New("history expectation exceeds its part bound")
		}
		parts := make([]HistoryExpectedPart, len(message.Parts))
		seenParts := make(map[string]struct{}, len(message.Parts))
		for partIndex, part := range message.Parts {
			if len(part.PartID) > MaxSendIDBytes || strings.ContainsRune(part.PartID, '\x00') {
				return errors.New("history expectation has invalid source part identity")
			}
			if _, duplicate := seenParts[part.PartID]; duplicate {
				return errors.New("history expectation repeats a source part")
			}
			seenParts[part.PartID] = struct{}{}
			parts[partIndex] = part
		}
		snapshot.Messages[index] = HistoryExpectedMessage{MessageID: message.MessageID, Parts: parts}
	}
	payload, err := json.Marshal(snapshot)
	if err != nil {
		return fmt.Errorf("encode history page expectation: %w", err)
	}
	if len(payload) > MaxHistoryExpectationBytes {
		return errors.New("history page expectation exceeds its byte bound")
	}
	requestPayload, err := json.Marshal(request)
	if err != nil {
		return fmt.Errorf("encode history request for expectation: %w", err)
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin history page expectation: %w", err)
	}
	defer txn.Rollback()
	var storedRequest, status, sourceCursor string
	var checkpoint int64
	err = txn.QueryRowContext(ctx, `
		SELECT request.payload, request.status, checkpoint.checkpoint_generation,
			COALESCE(checkpoint.source_cursor, '')
		FROM local_history_request AS request
		JOIN local_history_checkpoint AS checkpoint USING (network, account_id, portal_id)
		WHERE request.network=? AND request.account_id=? AND request.portal_id=? AND request.request_id=?
	`, request.Network, request.AccountID, request.PortalID, request.RequestID).Scan(
		&storedRequest, &status, &checkpoint, &sourceCursor,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrHistoryRequestMissing
	}
	if err != nil {
		return fmt.Errorf("read history request before expectation: %w", err)
	}
	if storedRequest != string(requestPayload) {
		return ErrHistoryRequestConflict
	}
	if status != string(HistoryRunning) {
		return ErrHistoryRequestTransition
	}
	if checkpoint != request.ExpectedCheckpoint || sourceCursor != expected.SourceCursor {
		return ErrHistoryCheckpointConflict
	}
	var existing string
	err = txn.QueryRowContext(ctx, `
		SELECT body FROM local_history_page_expectation
		WHERE network=? AND account_id=? AND portal_id=? AND request_id=?
	`, request.Network, request.AccountID, request.PortalID, request.RequestID).Scan(&existing)
	if err == nil {
		if existing != string(payload) {
			return ErrHistoryExpectationConflict
		}
		return txn.Commit()
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("read existing history page expectation: %w", err)
	}
	_, err = txn.ExecContext(ctx, `
		INSERT INTO local_history_page_expectation (
			network, account_id, portal_id, request_id, body, created_at
		) VALUES (?, ?, ?, ?, ?, ?)
	`, request.Network, request.AccountID, request.PortalID, request.RequestID,
		string(payload), time.Now().UTC().Format(time.RFC3339Nano))
	if err != nil {
		return fmt.Errorf("persist history page expectation: %w", err)
	}
	if err := txn.Commit(); err != nil {
		return fmt.Errorf("commit history page expectation: %w", err)
	}
	return nil
}

// CompareHistoryPageExpectation reports local observations, never accepted history coverage.
func (store *Store) CompareHistoryPageExpectation(ctx context.Context, request HistoryRequest, bridgeID string) (HistoryPageObservation, error) {
	if err := validateHistoryRequest(request); err != nil {
		return HistoryPageObservation{}, err
	}
	if !validSendID(bridgeID) {
		return HistoryPageObservation{}, errors.New("history comparison has invalid bridge identity")
	}
	requestPayload, err := json.Marshal(request)
	if err != nil {
		return HistoryPageObservation{}, fmt.Errorf("encode history request for comparison: %w", err)
	}
	txn, err := store.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return HistoryPageObservation{}, fmt.Errorf("begin history comparison: %w", err)
	}
	defer txn.Rollback()
	var storedRequest, status, sourceCursor string
	var expectation sql.NullString
	var checkpoint int64
	err = txn.QueryRowContext(ctx, `
		SELECT request.payload, request.status, checkpoint.checkpoint_generation,
			COALESCE(checkpoint.source_cursor, ''), expectation.body
		FROM local_history_request AS request
		JOIN local_history_checkpoint AS checkpoint USING (network, account_id, portal_id)
		LEFT JOIN local_history_page_expectation AS expectation USING (network, account_id, portal_id, request_id)
		WHERE request.network=? AND request.account_id=? AND request.portal_id=? AND request.request_id=?
	`, request.Network, request.AccountID, request.PortalID, request.RequestID).Scan(
		&storedRequest, &status, &checkpoint, &sourceCursor, &expectation,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return HistoryPageObservation{}, ErrHistoryRequestMissing
	}
	if err != nil {
		return HistoryPageObservation{}, fmt.Errorf("read history comparison scope: %w", err)
	}
	if storedRequest != string(requestPayload) {
		return HistoryPageObservation{}, ErrHistoryRequestConflict
	}
	if status != string(HistoryRunning) {
		return HistoryPageObservation{}, ErrHistoryRequestTransition
	}
	if checkpoint != request.ExpectedCheckpoint {
		return HistoryPageObservation{}, ErrHistoryCheckpointConflict
	}
	if !expectation.Valid {
		return HistoryPageObservation{}, ErrHistoryExpectationMissing
	}
	var expected HistoryPageExpectation
	if err := json.Unmarshal([]byte(expectation.String), &expected); err != nil {
		return HistoryPageObservation{}, fmt.Errorf("decode history page expectation: %w", err)
	}
	if expected.SourceCursor != sourceCursor || len(expected.Messages) > request.MaxMessages {
		return HistoryPageObservation{}, ErrHistoryCheckpointConflict
	}
	observed := HistoryPageObservation{
		Parts:              make([]HistoryPartObservation, 0),
		ZeroPartMessageIDs: make([]string, 0),
	}
	partCount := 0
	for _, message := range expected.Messages {
		if len(message.Parts) == 0 {
			observed.ZeroPartMessageIDs = append(observed.ZeroPartMessageIDs, message.MessageID)
		}
		partCount += len(message.Parts)
		if partCount > MaxHistoryPageParts {
			return HistoryPageObservation{}, errors.New("stored history expectation exceeds its part bound")
		}
		for _, part := range message.Parts {
			item := HistoryPartObservation{MessageID: message.MessageID, PartID: part.PartID}
			var mappedEventID string
			err := txn.QueryRowContext(ctx, `
				SELECT mxid FROM message
				WHERE bridge_id=? AND room_id=? AND room_receiver=? AND id=? AND part_id=?
			`, bridgeID, request.PortalID, request.AccountID, message.MessageID, part.PartID).Scan(&mappedEventID)
			if errors.Is(err, sql.ErrNoRows) {
				item.Status = HistoryPartMissingMapping
				observed.Parts = append(observed.Parts, item)
				continue
			}
			if err != nil {
				return HistoryPageObservation{}, fmt.Errorf("read history bridge part: %w", err)
			}
			var localEventID string
			err = txn.QueryRowContext(ctx, `
				SELECT event_id FROM local_event
				WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=?
					AND message_id=? AND part_id=? AND event_id=?
			`, request.Network, request.AccountID, request.PortalID, request.AccountID,
				message.MessageID, part.PartID, mappedEventID).Scan(&localEventID)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return HistoryPageObservation{}, fmt.Errorf("read history local part: %w", err)
			}
			if part.DontBridge {
				if err == nil {
					item.Status = HistoryPartUnexpectedEvent
				} else {
					item.Status = HistoryPartMappedSkip
				}
			} else if errors.Is(err, sql.ErrNoRows) {
				item.Status = HistoryPartMissingEvent
			} else {
				item.Status = HistoryPartSent
			}
			observed.Parts = append(observed.Parts, item)
		}
	}
	if err := txn.Commit(); err != nil {
		return HistoryPageObservation{}, fmt.Errorf("finish history comparison: %w", err)
	}
	return observed, nil
}

func readHistoryRequestPayload(ctx context.Context, queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, request HistoryRequest) (string, error) {
	var payload string
	err := queryer.QueryRowContext(ctx, `
		SELECT payload FROM local_history_request
		WHERE network=? AND account_id=? AND portal_id=? AND request_id=?
	`, request.Network, request.AccountID, request.PortalID, request.RequestID).Scan(&payload)
	return payload, err
}

func readHistoryRequestState(ctx context.Context, queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, network, accountID, portalID, requestID string) (HistoryState, error) {
	state, err := readHistoryState(ctx, queryer, network, accountID, portalID)
	if err != nil {
		return HistoryState{}, err
	}
	var status string
	err = queryer.QueryRowContext(ctx, `
		SELECT status FROM local_history_request
		WHERE network=? AND account_id=? AND portal_id=? AND request_id=?
	`, network, accountID, portalID, requestID).Scan(&status)
	if err != nil {
		return HistoryState{}, fmt.Errorf("read local history request state: %w", err)
	}
	state.RequestID = requestID
	state.Status = HistoryRequestStatus(status)
	return state, nil
}

func readHistoryState(ctx context.Context, queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, network, accountID, portalID string) (HistoryState, error) {
	state := HistoryState{Status: HistoryIdle, Availability: HistoryUnknown}
	err := queryer.QueryRowContext(ctx, `
		SELECT checkpoint_generation, availability FROM local_history_checkpoint
		WHERE network=? AND account_id=? AND portal_id=?
	`, network, accountID, portalID).Scan(&state.CheckpointGeneration, &state.Availability)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return HistoryState{}, fmt.Errorf("read local history checkpoint state: %w", err)
	}
	var requestID, status string
	err = queryer.QueryRowContext(ctx, `
		SELECT request_id, status FROM local_history_request
		WHERE network=? AND account_id=? AND portal_id=?
		ORDER BY created_at DESC, request_id DESC LIMIT 1
	`, network, accountID, portalID).Scan(&requestID, &status)
	if err == nil {
		state.RequestID = requestID
		state.Status = HistoryRequestStatus(status)
	} else if !errors.Is(err, sql.ErrNoRows) {
		return HistoryState{}, fmt.Errorf("read latest local history request: %w", err)
	}
	return state, nil
}

func (store *Store) ReadHistoryState(ctx context.Context, network, accountID, portalID string) (HistoryState, error) {
	if !validHistoryScope(network, accountID, portalID) {
		return HistoryState{}, errors.New("invalid local history state scope")
	}
	return readHistoryState(ctx, store.db, network, accountID, portalID)
}

func (store *Store) CancelHistoryRequest(ctx context.Context, network, accountID, portalID, requestID string) (HistoryState, error) {
	if !validHistoryScope(network, accountID, portalID) || !validSendID(requestID) {
		return HistoryState{}, errors.New("invalid local history cancellation scope")
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return HistoryState{}, fmt.Errorf("begin local history cancellation: %w", err)
	}
	defer txn.Rollback()
	var status string
	err = txn.QueryRowContext(ctx, `
		SELECT status FROM local_history_request
		WHERE network=? AND account_id=? AND portal_id=? AND request_id=?
	`, network, accountID, portalID, requestID).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		return HistoryState{}, ErrHistoryRequestMissing
	}
	if err != nil {
		return HistoryState{}, fmt.Errorf("read local history request before cancellation: %w", err)
	}
	if HistoryRequestStatus(status) == HistoryCancelled {
		state, err := readHistoryRequestState(ctx, txn, network, accountID, portalID, requestID)
		if err != nil {
			return HistoryState{}, err
		}
		if err := txn.Commit(); err != nil {
			return HistoryState{}, fmt.Errorf("commit repeated history cancellation: %w", err)
		}
		return state, nil
	}
	if !activeHistoryStatus(HistoryRequestStatus(status)) {
		return HistoryState{}, ErrHistoryRequestTransition
	}
	result, err := txn.ExecContext(ctx, `
		UPDATE local_history_request SET status='cancelled', updated_at=?
		WHERE network=? AND account_id=? AND portal_id=? AND request_id=? AND status=?
	`, time.Now().UTC().Format(time.RFC3339Nano), network, accountID, portalID, requestID, status)
	if err != nil {
		return HistoryState{}, fmt.Errorf("cancel local history request: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil || changed != 1 {
		return HistoryState{}, ErrHistoryRequestTransition
	}
	state, err := readHistoryRequestState(ctx, txn, network, accountID, portalID, requestID)
	if err != nil {
		return HistoryState{}, err
	}
	if err := txn.Commit(); err != nil {
		return HistoryState{}, fmt.Errorf("commit local history cancellation: %w", err)
	}
	return state, nil
}

func (store *Store) TransitionHistoryRequest(ctx context.Context, network, accountID, portalID, requestID string, expected, next HistoryRequestStatus) (HistoryState, error) {
	if !validHistoryScope(network, accountID, portalID) || !validSendID(requestID) {
		return HistoryState{}, errors.New("invalid local history transition scope")
	}
	if !allowedHistoryTransition(expected, next) {
		return HistoryState{}, ErrHistoryRequestTransition
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return HistoryState{}, fmt.Errorf("begin local history transition: %w", err)
	}
	defer txn.Rollback()
	result, err := txn.ExecContext(ctx, `
		UPDATE local_history_request SET status=?, updated_at=?
		WHERE network=? AND account_id=? AND portal_id=? AND request_id=? AND status=?
	`, string(next), time.Now().UTC().Format(time.RFC3339Nano), network, accountID, portalID, requestID, string(expected))
	if err != nil {
		return HistoryState{}, fmt.Errorf("update local history request state: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil || changed != 1 {
		return HistoryState{}, ErrHistoryRequestTransition
	}
	state, err := readHistoryRequestState(ctx, txn, network, accountID, portalID, requestID)
	if err != nil {
		return HistoryState{}, err
	}
	if err := txn.Commit(); err != nil {
		return HistoryState{}, fmt.Errorf("commit local history transition: %w", err)
	}
	return state, nil
}

func validHistoryScope(network, accountID, portalID string) bool {
	return (network == "whatsapp" || network == "instagram" || network == "facebook_messenger") &&
		validSendID(accountID) && validSendID(portalID)
}

func activeHistoryStatus(status HistoryRequestStatus) bool {
	return status == HistoryQueued || status == HistoryRunning || status == HistoryWaitingForSource
}

func allowedHistoryTransition(current, next HistoryRequestStatus) bool {
	switch current {
	case HistoryQueued:
		return next == HistoryRunning || next == HistoryCancelled || next == HistoryInterrupted || next == HistoryFailed
	case HistoryRunning:
		return next == HistoryWaitingForSource || next == HistoryCancelled || next == HistoryInterrupted || next == HistoryFailed
	case HistoryWaitingForSource:
		return next == HistoryRunning || next == HistoryCancelled || next == HistoryInterrupted || next == HistoryFailed
	default:
		return false
	}
}

func (store *Store) ConnectionID() string {
	return store.connectionID
}

func (store *Store) RecordFirstWhatsAppLineage(ctx context.Context, bridgeID, accountID, attemptID string) (string, error) {
	if bridgeID != WhatsAppBridgeID {
		return "", errors.New("WhatsApp lineage has a foreign bridge")
	}
	for _, value := range []string{accountID, attemptID} {
		if value == "" || len(value) > 256 || strings.ContainsRune(value, '\x00') {
			return "", errors.New("WhatsApp lineage has invalid identity")
		}
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return "", fmt.Errorf("begin WhatsApp lineage: %w", err)
	}
	defer txn.Rollback()
	var linked bool
	err = txn.QueryRowContext(ctx, `SELECT EXISTS (
		SELECT 1 FROM user_login WHERE bridge_id=? AND user_mxid=? AND id=?
	)`, bridgeID, OwnerID, accountID).Scan(&linked)
	if err != nil {
		return "", fmt.Errorf("verify persisted WhatsApp login: %w", err)
	} else if !linked {
		return "", errors.New("WhatsApp lineage has no exact local login")
	}
	var savedBridge, savedOwner, savedConnection, savedAttempt, epoch string
	err = txn.QueryRowContext(ctx, `SELECT bridge_id,owner_id,connection_id,attempt_id,epoch
		FROM local_account_lineage WHERE network='whatsapp' AND account_id=?`, accountID).Scan(
		&savedBridge, &savedOwner, &savedConnection, &savedAttempt, &epoch)
	if err == nil {
		if savedBridge != bridgeID || savedOwner != string(OwnerID) ||
			savedConnection != store.connectionID || savedAttempt != attemptID {
			return "", errors.New("WhatsApp lineage conflicts with retained first pairing")
		}
	} else if errors.Is(err, sql.ErrNoRows) {
		random := make([]byte, 24)
		if _, err := rand.Read(random); err != nil {
			return "", err
		}
		epoch = hex.EncodeToString(random)
		_, err = txn.ExecContext(ctx, `INSERT INTO local_account_lineage
			(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
			VALUES ('whatsapp',?,?,?,?,?,?,?)`, accountID, bridgeID, OwnerID, store.connectionID,
			attemptID, epoch, time.Now().UTC().Format(time.RFC3339Nano))
		if err != nil {
			return "", fmt.Errorf("persist WhatsApp lineage: %w", err)
		}
	} else {
		return "", fmt.Errorf("read WhatsApp lineage: %w", err)
	}
	// Commit checks only the transaction's derived context, which is cancelled
	// after ctx itself. Checking ctx here means a cancellation that anyone could
	// already observe always rolls the marker back.
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if err := txn.Commit(); err != nil {
		return "", fmt.Errorf("commit WhatsApp lineage: %w", err)
	}
	return epoch, nil
}

func (store *Store) SaveInbound(ctx context.Context, message InboundMessage) (string, error) {
	if message.Network == "" || message.AccountID == "" || message.PortalID == "" || message.MessageID == "" || message.SenderID == "" || message.SourceTime.IsZero() {
		return "", errors.New("inbound message lacks verified source identity")
	}
	if len(message.Text) > MaxTextBytes || utf8.RuneCountInString(message.Text) > MaxTextRunes {
		return "", errors.New("inbound text exceeds local event bound")
	}
	if message.ReceiverID != message.AccountID {
		return "", errors.New("portal receiver does not match linked account")
	}
	if message.ReplyToPartID != nil && message.ReplyToID == "" {
		return "", errors.New("reply part lacks a source message")
	}
	var originalMessageAt *string
	if message.OriginalMessageAt != nil {
		original := message.OriginalMessageAt.UTC()
		if message.Network != "whatsapp" || (message.RevisionID != "" && message.RevisionID != "0") ||
			message.SourceEvidence != nil || original.IsZero() || !original.Equal(message.SourceTime) {
			return "", errors.New("original timestamp lacks ordinary WhatsApp evidence")
		}
		encoded := original.Format(time.RFC3339Nano)
		originalMessageAt = &encoded
	}
	if evidence := message.SourceEvidence; evidence != nil {
		count, err := strconv.ParseInt(evidence.Token, 10, 64)
		if evidence.Family != "messenger_ls_edit" || err != nil || count <= 0 ||
			strconv.FormatInt(count, 10) != evidence.Token ||
			message.RevisionID != evidence.Family+":"+evidence.Token {
			return "", errors.New("source edit evidence does not match local observation key")
		}
	}
	parts := []string{message.Network, message.AccountID, message.PortalID, message.ReceiverID, message.MessageID, message.PartID, message.RevisionID}
	for _, part := range parts {
		if strings.ContainsRune(part, '\x00') {
			return "", errors.New("source identity contains a NUL byte")
		}
	}
	digestRoomID := eventDigestRoom(localRoomID(message.Network, message.PortalID, message.ReceiverID))
	baseID := deterministicID(digestRoomID, message.PortalID, message.ReceiverID, message.MessageID, message.PartID)
	if message.RevisionID != "" && message.RevisionID != "0" {
		baseID = deterministicID(baseID, message.RevisionID)
	}
	eventID := "$" + baseID + ":" + ServerName

	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return "", fmt.Errorf("begin local event: %w", err)
	}
	defer txn.Rollback()
	var removedSequence int64
	err = txn.QueryRowContext(ctx, `SELECT sequence FROM local_message_removal
		WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?`,
		message.Network, message.AccountID, message.PortalID, message.ReceiverID, message.MessageID).Scan(&removedSequence)
	if err == nil {
		return "", ErrMessageRemoved
	} else if !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("check source removal: %w", err)
	}
	var sequence int64
	err = txn.QueryRowContext(ctx, `SELECT sequence FROM local_event WHERE event_id=?`, eventID).Scan(&sequence)
	if errors.Is(err, sql.ErrNoRows) {
		sequence, err = allocateObservationSequence(ctx, txn)
	}
	if err != nil {
		return "", fmt.Errorf("resolve local observation sequence: %w", err)
	}
	insertResult, err := txn.ExecContext(ctx, `
		INSERT OR IGNORE INTO local_event (
			sequence, event_id, network, account_id, portal_id, receiver_id, message_id, part_id,
			revision_id, sender_id, source_time, observed_at, text, reply_to_id, reply_to_part_id, media_handle, media_kind,
			media_name, media_size, media_duration_ms, original_message_at, link_epoch
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
			(SELECT epoch FROM local_account_lineage WHERE network=? AND account_id=?
			 AND connection_id=? AND bridge_id='`+WhatsAppBridgeID+`' AND owner_id=?))
	`, sequence, eventID, message.Network, message.AccountID, message.PortalID, message.ReceiverID,
		message.MessageID, message.PartID, message.RevisionID, message.SenderID,
		message.SourceTime.UTC().Format(time.RFC3339Nano), time.Now().UTC().Format(time.RFC3339Nano),
		message.Text, message.ReplyToID, message.ReplyToPartID,
		message.MediaHandle, message.MediaKind, message.MediaName, message.MediaSize, message.MediaDurationMs,
		originalMessageAt, message.Network, message.AccountID, store.connectionID, OwnerID)
	if err != nil {
		return "", fmt.Errorf("persist local event: %w", err)
	}
	inserted, err := insertResult.RowsAffected()
	if err != nil {
		return "", fmt.Errorf("read local event insert result: %w", err)
	}
	if inserted == 0 && message.SenderID == message.AccountID {
		// A message of the account's own saved before it was saved under the account's id (C150) takes it when the
		// source tells it again, so the replay below is the same message.
		if _, err := txn.ExecContext(ctx, `UPDATE local_event SET sender_id = ? WHERE event_id = ? AND sender_id != ?`,
			message.AccountID, eventID, message.AccountID); err != nil {
			return "", fmt.Errorf("save the account's own message under the account: %w", err)
		}
	}
	var saved LocalMessage
	var savedTime string
	var savedReplyPart sql.NullString
	var savedOriginal sql.NullString
	err = txn.QueryRowContext(ctx, `
		SELECT sequence, event_id, sender_id, source_time, text, reply_to_id, reply_to_part_id, media_handle, original_message_at
		FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=?
			AND message_id=? AND part_id=? AND revision_id=?
	`, parts[0], parts[1], parts[2], parts[3], parts[4], parts[5], parts[6]).Scan(
		&saved.Sequence, &saved.EventID, &saved.SenderID, &savedTime, &saved.Text,
		&saved.ReplyToID, &savedReplyPart, &saved.MediaHandle, &savedOriginal)
	if err != nil {
		return "", fmt.Errorf("read local event: %w", err)
	}
	if saved.EventID != eventID || saved.SenderID != message.SenderID ||
		savedTime != message.SourceTime.UTC().Format(time.RFC3339Nano) ||
		saved.Text != message.Text || saved.ReplyToID != message.ReplyToID ||
		savedReplyPart.Valid != (message.ReplyToPartID != nil) ||
		(savedReplyPart.Valid && savedReplyPart.String != *message.ReplyToPartID) ||
		saved.MediaHandle != message.MediaHandle {
		return "", errors.New("conflicting replay of a source revision")
	}
	var savedFamily, savedToken string
	err = txn.QueryRowContext(ctx, `
		SELECT family, token FROM local_source_evidence WHERE event_id=?
	`, eventID).Scan(&savedFamily, &savedToken)
	if errors.Is(err, sql.ErrNoRows) {
		if message.SourceEvidence != nil {
			if inserted != 1 {
				return "", errors.New("existing local event has no source edit evidence")
			}
			_, err = txn.ExecContext(ctx, `
				INSERT INTO local_source_evidence (event_id, family, token)
				VALUES (?, ?, ?)
			`, eventID, message.SourceEvidence.Family, message.SourceEvidence.Token)
			if err != nil {
				return "", fmt.Errorf("persist source edit evidence: %w", err)
			}
		}
	} else if err != nil {
		return "", fmt.Errorf("read source edit evidence: %w", err)
	} else if message.SourceEvidence == nil ||
		savedFamily != message.SourceEvidence.Family || savedToken != message.SourceEvidence.Token {
		return "", errors.New("conflicting replay of source edit evidence")
	}
	if savedOriginal.Valid {
		if message.Network != "whatsapp" || (message.RevisionID != "" && message.RevisionID != "0") ||
			message.SourceEvidence != nil || savedOriginal.String != savedTime ||
			(originalMessageAt != nil && savedOriginal.String != *originalMessageAt) {
			return "", errors.New("conflicting replay of original message time")
		}
	} else if originalMessageAt != nil {
		result, updateErr := txn.ExecContext(ctx, `
			UPDATE local_event SET original_message_at=? WHERE event_id=? AND original_message_at IS NULL
		`, *originalMessageAt, eventID)
		if updateErr != nil {
			return "", fmt.Errorf("bind original message time: %w", updateErr)
		}
		changed, updateErr := result.RowsAffected()
		if updateErr != nil || changed != 1 {
			return "", errors.New("original message time changed before binding")
		}
	}
	order, valid := contextTimeOrder(message.SourceTime)
	if !valid {
		return "", errors.New("source time is outside local context bounds")
	}
	if err := persistContextTimeIndex(ctx, txn, contextTimeIndexRecord{sequence, message.Network, message.AccountID, message.PortalID, message.ReceiverID, &order}); err != nil {
		return "", fmt.Errorf("persist local context time: %w", err)
	}
	if inserted == 1 {
		part := messagePart{message.Network, message.AccountID, message.PortalID, message.ReceiverID, message.MessageID, message.PartID}
		if err := indexMessagePart(ctx, txn, part); err != nil {
			return "", err
		}
	}
	if err := store.bindOwnSendProof(ctx, txn, message, eventID); err != nil {
		return "", err
	}
	if err := store.bindMetaEcho(ctx, txn, message, eventID); err != nil {
		return "", err
	}
	chatKey, err := registerChat(ctx, txn, message.Network, message.AccountID, message.PortalID, message.ReceiverID)
	if err != nil {
		return "", fmt.Errorf("register local chat: %w", err)
	}
	if err = txn.Commit(); err != nil {
		return "", fmt.Errorf("commit local event: %w", err)
	}
	store.notifyChange(LocalChange{ChatKey: chatKey, Sequence: sequence})
	return eventID, nil
}

func allocateObservationSequence(ctx context.Context, txn *sql.Tx) (int64, error) {
	var sequence int64
	err := txn.QueryRowContext(ctx, `UPDATE local_observation_cursor
		SET last_sequence=last_sequence+1
		WHERE id=1 AND last_sequence<9223372036854775807
		RETURNING last_sequence`).Scan(&sequence)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, errors.New("local observation sequence is exhausted")
	}
	return sequence, err
}

func (store *Store) SaveRemoval(ctx context.Context, removal InboundRemoval) (string, error) {
	if removal.Network != "whatsapp" || removal.AccountID == "" || removal.PortalID == "" ||
		removal.MessageID == "" || removal.MappedEventID == "" || removal.ReceiverID != removal.AccountID {
		return "", errors.New("message removal lacks a mapped account-local source")
	}
	for _, value := range []string{removal.Network, removal.AccountID, removal.PortalID, removal.ReceiverID,
		removal.MessageID, removal.PartID, removal.MappedEventID} {
		if strings.ContainsRune(value, '\x00') {
			return "", errors.New("message removal identity contains a NUL byte")
		}
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return "", fmt.Errorf("begin message removal: %w", err)
	}
	defer txn.Rollback()
	var mappedEventID string
	err = txn.QueryRowContext(ctx, `SELECT event_id FROM local_event
		WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? AND part_id=? AND event_id=?`,
		removal.Network, removal.AccountID, removal.PortalID, removal.ReceiverID, removal.MessageID,
		removal.PartID, removal.MappedEventID).Scan(&mappedEventID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errors.New("message removal has no exact mapped local part")
	} else if err != nil {
		return "", fmt.Errorf("verify mapped removal part: %w", err)
	}
	eventID := "$" + deterministicID("account-local-message-removal", removal.Network,
		removal.AccountID, removal.PortalID, removal.ReceiverID, removal.MessageID) + ":" + ServerName
	var savedEventID string
	var removalSequence int64
	err = txn.QueryRowContext(ctx, `SELECT sequence,event_id FROM local_message_removal
		WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?`,
		removal.Network, removal.AccountID, removal.PortalID, removal.ReceiverID, removal.MessageID).Scan(&removalSequence, &savedEventID)
	if err == nil {
		if savedEventID != eventID {
			return "", errors.New("stored removal observation identity conflicts")
		}
	} else if errors.Is(err, sql.ErrNoRows) {
		sequence, sequenceErr := allocateObservationSequence(ctx, txn)
		if sequenceErr != nil {
			return "", fmt.Errorf("allocate removal observation: %w", sequenceErr)
		}
		removalSequence = sequence
		_, err = txn.ExecContext(ctx, `INSERT INTO local_message_removal
			(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,observed_at,link_epoch)
			VALUES (?,?,?,?,?,?,?,?,
				(SELECT epoch FROM local_account_lineage WHERE network=? AND account_id=?
				 AND connection_id=? AND bridge_id='`+WhatsAppBridgeID+`' AND owner_id=?))`,
			sequence, eventID, removal.Network, removal.AccountID, removal.PortalID, removal.ReceiverID,
			removal.MessageID, time.Now().UTC().Format(time.RFC3339Nano), removal.Network,
			removal.AccountID, store.connectionID, OwnerID)
		if err != nil {
			return "", fmt.Errorf("persist message removal: %w", err)
		}
		_, err = txn.ExecContext(ctx, `UPDATE local_event SET text='',media_handle=''
			WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?`,
			removal.Network, removal.AccountID, removal.PortalID, removal.ReceiverID, removal.MessageID)
		if err != nil {
			return "", fmt.Errorf("clear removed local content: %w", err)
		}
	} else {
		return "", fmt.Errorf("read removal replay: %w", err)
	}
	_, err = txn.ExecContext(ctx, `DELETE FROM local_context_time_index WHERE sequence IN
 (SELECT sequence FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?)`,
		removal.Network, removal.AccountID, removal.PortalID, removal.ReceiverID, removal.MessageID)
	if err != nil {
		return "", fmt.Errorf("remove local context time: %w", err)
	}
	err = unindexMessage(ctx, txn, removal.Network, removal.AccountID, removal.PortalID, removal.ReceiverID, removal.MessageID)
	if err != nil {
		return "", err
	}
	if err := txn.Commit(); err != nil {
		return "", fmt.Errorf("commit message removal: %w", err)
	}
	store.notifyChange(LocalChange{ChatKey: ChatKey(removal.Network, removal.AccountID, removal.PortalID), Sequence: removalSequence})
	return eventID, nil
}

func (store *Store) ReadEvents(ctx context.Context, network, accountID string, after int64, limit int) ([]LocalMessage, error) {
	if network == "" || accountID == "" || after < 0 || limit < 1 || limit > MaxPageEvents {
		return nil, errors.New("invalid local event page")
	}
	rows, err := store.db.QueryContext(ctx, `
		WITH messages AS (
		SELECT sequence, event_id, network, account_id, portal_id, receiver_id,
			message_id, part_id, revision_id, sender_id, source_time, observed_at,
			text, reply_to_id, reply_to_part_id, media_handle, original_message_at, 0 AS removed
		FROM local_event WHERE network=:network AND account_id=:account AND sequence>:cursor
			AND NOT EXISTS (SELECT 1 FROM local_message_removal AS removal
				WHERE removal.network=local_event.network AND removal.account_id=local_event.account_id
				AND removal.portal_id=local_event.portal_id AND removal.receiver_id=local_event.receiver_id
				AND removal.message_id=local_event.message_id)
		ORDER BY sequence LIMIT :count), removals AS (
		SELECT sequence,event_id,network,account_id,portal_id,receiver_id,message_id,
			'','','',NULL,observed_at,'','',NULL,'',NULL,1 AS removed
		FROM local_message_removal WHERE network=:network AND account_id=:account AND sequence>:cursor
		ORDER BY sequence LIMIT :count)
		SELECT * FROM messages UNION ALL SELECT * FROM removals ORDER BY sequence LIMIT :count
	`, sql.Named("network", network), sql.Named("account", accountID), sql.Named("cursor", after), sql.Named("count", limit))
	if err != nil {
		return nil, fmt.Errorf("read local events: %w", err)
	}
	return scanLocalEvents(rows, limit)
}

func (store *Store) ReadRecentEvents(ctx context.Context, network, accountID string, before int64, limit int) ([]LocalMessage, error) {
	if network == "" || accountID == "" || before < 0 || limit < 1 || limit > MaxPageEvents {
		return nil, errors.New("invalid recent local event page")
	}
	cursorBound := ""
	args := []any{sql.Named("network", network), sql.Named("account", accountID), sql.Named("count", limit+1)}
	if before > 0 {
		cursorBound = " AND sequence<:cursor"
		args = append(args, sql.Named("cursor", before))
	}
	query := fmt.Sprintf(`WITH messages AS (
		SELECT sequence, event_id, network, account_id, portal_id, receiver_id,
			message_id, part_id, revision_id, sender_id, source_time, observed_at,
			text, reply_to_id, reply_to_part_id, media_handle, original_message_at, 0 AS removed
		FROM local_event WHERE network=:network AND account_id=:account%s
			AND NOT EXISTS (SELECT 1 FROM local_message_removal AS removal
				WHERE removal.network=local_event.network AND removal.account_id=local_event.account_id
				AND removal.portal_id=local_event.portal_id AND removal.receiver_id=local_event.receiver_id
				AND removal.message_id=local_event.message_id)
		ORDER BY sequence DESC LIMIT :count), removals AS (
		SELECT sequence,event_id,network,account_id,portal_id,receiver_id,message_id,
			'','','',NULL,observed_at,'','',NULL,'',NULL,1 AS removed
		FROM local_message_removal WHERE network=:network AND account_id=:account%s
		ORDER BY sequence DESC LIMIT :count)
		SELECT * FROM messages UNION ALL SELECT * FROM removals ORDER BY sequence DESC LIMIT :count`, cursorBound, cursorBound)
	rows, err := store.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("read recent local events: %w", err)
	}
	return scanLocalEvents(rows, limit+1)
}

func scanLocalEvents(rows *sql.Rows, capacity int) ([]LocalMessage, error) {
	defer rows.Close()
	events := make([]LocalMessage, 0, capacity)
	for rows.Next() {
		var item LocalMessage
		var sourceTime sql.NullString
		var observedAt sql.NullString
		var replyPart sql.NullString
		var originalMessageAt sql.NullString
		if err := rows.Scan(&item.Sequence, &item.EventID, &item.Network, &item.AccountID,
			&item.PortalID, &item.ReceiverID, &item.MessageID, &item.PartID,
			&item.RevisionID, &item.SenderID, &sourceTime, &observedAt, &item.Text,
			&item.ReplyToID, &replyPart, &item.MediaHandle, &originalMessageAt, &item.Removed); err != nil {
			return nil, fmt.Errorf("scan local event: %w", err)
		}
		if replyPart.Valid {
			item.ReplyToPartID = &replyPart.String
		}
		if !item.Removed {
			parsedTime, err := time.Parse(time.RFC3339Nano, sourceTime.String)
			if err != nil || !sourceTime.Valid {
				return nil, errors.New("invalid stored source timestamp")
			}
			item.SourceTime = parsedTime
		}
		if originalMessageAt.Valid {
			original, parseErr := time.Parse(time.RFC3339Nano, originalMessageAt.String)
			if parseErr != nil || original.IsZero() || original.UTC().Format(time.RFC3339Nano) != originalMessageAt.String ||
				!original.Equal(item.SourceTime) || item.Network != "whatsapp" ||
				(item.RevisionID != "" && item.RevisionID != "0") {
				return nil, errors.New("invalid stored original message time")
			}
			item.OriginalMessageAt = &original
		}
		if observedAt.Valid {
			observed, parseErr := time.Parse(time.RFC3339Nano, observedAt.String)
			if parseErr != nil {
				return nil, fmt.Errorf("parse local observation timestamp: %w", parseErr)
			}
			item.ObservedAt = &observed
		}
		events = append(events, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate local events: %w", err)
	}
	return events, nil
}

func (store *Store) ClaimSend(ctx context.Context, command SendCommand, sourceTransactionID, eventID string) (SendOutboxRecord, error) {
	record, _, err := store.claimSend(ctx, command, sourceTransactionID, eventID, nil)
	return record, err
}

func (store *Store) BeginSendDispatch(ctx context.Context, accountID, commandID, sourceTransactionID string) (SendOutboxRecord, error) {
	if !validSendID(accountID) || !validSendID(commandID) || !validSendID(sourceTransactionID) {
		return SendOutboxRecord{}, errors.New("send dispatch has invalid identity")
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return SendOutboxRecord{}, fmt.Errorf("begin send dispatch claim: %w", err)
	}
	defer txn.Rollback()
	record, err := readSendOutbox(ctx, txn, accountID, commandID)
	if err != nil {
		return SendOutboxRecord{}, err
	}
	if record.SourceTransactionID != sourceTransactionID {
		return SendOutboxRecord{}, errors.New("send dispatch transaction does not match original claim")
	}
	result, err := txn.ExecContext(ctx, `
		UPDATE local_send_outbox SET dispatch_started=1, updated_at=?
		WHERE account_id=? AND command_id=? AND source_transaction_id=?
			AND status='queued' AND dispatch_started=0
	`, time.Now().UTC().Format(time.RFC3339Nano), accountID, commandID, sourceTransactionID)
	if err != nil {
		return SendOutboxRecord{}, fmt.Errorf("mark send dispatch started: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil || changed != 1 {
		return SendOutboxRecord{}, errors.New("send dispatch is already started or no longer queued")
	}
	if err := txn.Commit(); err != nil {
		return SendOutboxRecord{}, fmt.Errorf("commit send dispatch claim: %w", err)
	}
	store.notifyChange(LocalChange{ChatKey: ChatKey(record.Command.Network, record.Command.AccountID, record.Command.PortalID)})
	return record.SendOutboxRecord, nil
}

func validateSendCommand(command SendCommand) error {
	if command.Network != "whatsapp" && command.Network != "instagram" && command.Network != "facebook_messenger" {
		return errors.New("send command has unsupported network")
	}
	for _, id := range []string{command.AccountID, command.CommandID, command.PortalID} {
		if !validSendID(id) {
			return errors.New("send command has invalid source identity")
		}
	}
	if len(command.Text) > MaxTextBytes || utf8.RuneCountInString(command.Text) > MaxTextRunes || strings.ContainsRune(command.Text, '\x00') ||
		(strings.TrimSpace(command.Text) == "" && command.Attachment == nil) {
		return errors.New("send text exceeds local bound or contains a NUL byte")
	}
	if command.Attachment != nil {
		if err := validateSendAttachment(*command.Attachment); err != nil {
			return err
		}
	}
	if command.ReplyToPartID != nil && command.ReplyToMessageID == "" {
		return errors.New("reply part lacks a source message")
	}
	if command.ReplyToMessageID != "" && !validSendID(command.ReplyToMessageID) {
		return errors.New("send command has invalid reply identity")
	}
	if command.ReplyToPartID != nil && (len(*command.ReplyToPartID) > MaxSendIDBytes || strings.ContainsRune(*command.ReplyToPartID, '\x00')) {
		return errors.New("send command has invalid reply part")
	}
	return nil
}

func validateSendAttachment(attachment SendAttachment) error {
	switch attachment.Kind {
	case "location":
		if attachment.Name != "" || attachment.Mime != "" || attachment.Size != 0 ||
			attachment.LatitudeE6 < -90_000_000 || attachment.LatitudeE6 > 90_000_000 ||
			attachment.LongitudeE6 < -180_000_000 || attachment.LongitudeE6 > 180_000_000 {
			return errors.New("send location is malformed")
		}
	case "image", "video", "audio", "file":
		if attachment.Name == "" || len(attachment.Name) > MaxSendNameBytes || attachment.Size <= 0 ||
			attachment.LatitudeE6 != 0 || attachment.LongitudeE6 != 0 {
			return errors.New("send file is malformed")
		}
	default:
		return errors.New("send attachment has an unknown kind")
	}
	if len(attachment.Mime) > 128 || strings.ContainsRune(attachment.Name+attachment.Mime, '\x00') {
		return errors.New("send attachment has an oversized or NUL field")
	}
	return nil
}

func validSendID(value string) bool {
	return value != "" && len(value) <= MaxSendIDBytes && !strings.ContainsRune(value, '\x00')
}

type storedSendOutboxRecord struct {
	SendOutboxRecord
	Payload string
}

func readSendOutbox(ctx context.Context, queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, accountID, commandID string) (storedSendOutboxRecord, error) {
	var payload string
	var record SendOutboxRecord
	var epoch, echo sql.NullString
	err := queryer.QueryRowContext(ctx, `
        SELECT payload,source_transaction_id,event_id,status,send_sequence,created_at,dispatch_started,send_link_epoch,echo_event_id
        FROM local_send_outbox WHERE account_id=? AND command_id=?
    `, accountID, commandID).Scan(&payload, &record.SourceTransactionID, &record.EventID, &record.Status, &record.Sequence, &record.CreatedAt, &record.DispatchStarted, &epoch, &echo)
	if err != nil {
		return storedSendOutboxRecord{}, fmt.Errorf("read send outbox command: %w", err)
	}
	if err := json.Unmarshal([]byte(payload), &record.Command); err != nil {
		return storedSendOutboxRecord{}, errors.New("invalid stored send command")
	}
	if epoch.Valid {
		record.LinkEpoch = &epoch.String
	}
	if echo.Valid {
		record.EchoEventID = &echo.String
	}
	return storedSendOutboxRecord{SendOutboxRecord: record, Payload: payload}, nil
}

func (store *Store) UpdateSendStatus(ctx context.Context, accountID, commandID, sourceTransactionID string, next SendStatus) (SendOutboxRecord, error) {
	if !validSendID(accountID) || !validSendID(commandID) || !validSendID(sourceTransactionID) {
		return SendOutboxRecord{}, errors.New("send status update has invalid identity")
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return SendOutboxRecord{}, fmt.Errorf("begin send status update: %w", err)
	}
	defer txn.Rollback()
	current, err := readSendOutbox(ctx, txn, accountID, commandID)
	if err != nil {
		return SendOutboxRecord{}, err
	}
	if current.SourceTransactionID != sourceTransactionID {
		return SendOutboxRecord{}, errors.New("send status transaction does not match original claim")
	}
	if current.Status == next {
		return current.SendOutboxRecord, nil
	}
	if !allowedSendTransition(current.Status, next) {
		return SendOutboxRecord{}, errors.New("illegal send status transition")
	}
	updatedAt := time.Now().UTC().Format(time.RFC3339Nano)
	result, err := txn.ExecContext(ctx, `
		UPDATE local_send_outbox SET status=?, updated_at=?
		WHERE account_id=? AND command_id=? AND source_transaction_id=? AND status=?
	`, string(next), updatedAt, accountID, commandID, sourceTransactionID, string(current.Status))
	if err != nil {
		return SendOutboxRecord{}, fmt.Errorf("update send status: %w", err)
	}
	changed, err := result.RowsAffected()
	if err != nil || changed != 1 {
		return SendOutboxRecord{}, errors.New("send status changed concurrently")
	}
	current.Status = next
	if err := txn.Commit(); err != nil {
		return SendOutboxRecord{}, fmt.Errorf("commit send status: %w", err)
	}
	return current.SendOutboxRecord, nil
}

func allowedSendTransition(current, next SendStatus) bool {
	switch current {
	case SendQueued:
		return next == SendSourceConfirmed || next == SendRetryableFailure ||
			next == SendPermanentFailure || next == SendOutcomeUnknown
	case SendRetryableFailure:
		return next == SendSourceConfirmed ||
			next == SendPermanentFailure || next == SendOutcomeUnknown
	case SendOutcomeUnknown:
		return next == SendSourceConfirmed || next == SendRetryableFailure ||
			next == SendPermanentFailure
	default:
		return false
	}
}
