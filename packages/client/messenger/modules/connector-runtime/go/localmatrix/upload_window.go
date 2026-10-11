package localmatrix

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode/utf8"
)

var ErrUploadWindowMissing = errors.New("local observation window is missing")
var ErrUploadWindowCoverage = errors.New("local observation window coverage is unknown")

// UploadWindow certifies retained identity membership, not content or upload eligibility.
type UploadWindow struct {
	ID              int64
	ConnectionID    string
	Network         string
	AccountID       string
	LinkEpoch       *string
	AfterSequence   int64
	ThroughSequence int64
	MemberCount     int64
	IdentityDigest  string
	ClosedAt        string
}

type UploadWindowMember struct {
	Sequence   int64
	Kind       string
	EventID    string
	Network    string
	AccountID  string
	PortalID   string
	ReceiverID string
	MessageID  string
	PartID     *string
	RevisionID *string
	LinkEpoch  *string
}

const uploadWindowIdentityColumns = `
	CASE WHEN length(CAST(event_id AS BLOB))<=256 THEN event_id END AS event_id,
	CASE WHEN length(CAST(network AS BLOB))<=256 THEN network END AS network,
	CASE WHEN length(CAST(account_id AS BLOB))<=256 THEN account_id END AS account_id,
	CASE WHEN length(CAST(portal_id AS BLOB))<=256 THEN portal_id END AS portal_id,
	CASE WHEN length(CAST(receiver_id AS BLOB))<=256 THEN receiver_id END AS receiver_id,
	CASE WHEN length(CAST(message_id AS BLOB))<=256 THEN message_id END AS message_id,
	CASE WHEN length(CAST(link_epoch AS BLOB))<=48 THEN link_epoch END AS link_epoch`

const uploadWindowInvalidIdentity = `
	length(CAST(event_id AS BLOB))>256 OR length(CAST(network AS BLOB))>256 OR
	length(CAST(account_id AS BLOB))>256 OR length(CAST(portal_id AS BLOB))>256 OR
	length(CAST(receiver_id AS BLOB))>256 OR length(CAST(message_id AS BLOB))>256 OR
	COALESCE(length(CAST(link_epoch AS BLOB)),0)>48`

const uploadWindowMembersSQL = `WITH events AS (
	SELECT sequence, 'event' AS kind, ` + uploadWindowIdentityColumns + `,
		CASE WHEN length(CAST(part_id AS BLOB))<=256 THEN part_id END AS part_id,
		CASE WHEN length(CAST(revision_id AS BLOB))<=256 THEN revision_id END AS revision_id,
		CASE WHEN ` + uploadWindowInvalidIdentity + ` OR length(CAST(part_id AS BLOB))>256
			OR length(CAST(revision_id AS BLOB))>256 THEN 1 ELSE 0 END AS invalid_identity
	FROM local_event WHERE network=:network AND account_id=:account
		AND sequence>:after AND sequence<=:through ORDER BY sequence LIMIT :limit
), removals AS (
	SELECT sequence, 'removal' AS kind, ` + uploadWindowIdentityColumns + `,
		NULL AS part_id, NULL AS revision_id,
		CASE WHEN ` + uploadWindowInvalidIdentity + ` THEN 1 ELSE 0 END AS invalid_identity
	FROM local_message_removal WHERE network=:network AND account_id=:account
		AND sequence>:after AND sequence<=:through ORDER BY sequence LIMIT :limit
)
SELECT * FROM events UNION ALL SELECT * FROM removals ORDER BY sequence LIMIT :limit`

const uploadWindowSummaryColumns = `
	CASE WHEN typeof(window_id)='integer' THEN window_id ELSE 0 END,
	CASE WHEN length(CAST(connection_id AS BLOB))<=48 THEN connection_id END,
	CASE WHEN length(CAST(network AS BLOB))<=256 THEN network END,
	CASE WHEN length(CAST(account_id AS BLOB))<=256 THEN account_id END,
	CASE WHEN length(CAST(link_epoch AS BLOB))<=48 THEN link_epoch END,
	CASE WHEN typeof(after_sequence)='integer' THEN after_sequence ELSE -1 END,
	CASE WHEN typeof(through_sequence)='integer' THEN through_sequence ELSE -1 END,
	CASE WHEN typeof(member_count)='integer' THEN member_count ELSE 0 END,
	CASE WHEN length(CAST(identity_digest AS BLOB))<=64 THEN identity_digest END,
	CASE WHEN length(CAST(closed_at AS BLOB))<=64 THEN closed_at END,
	CASE WHEN length(CAST(connection_id AS BLOB))>48 OR
		length(CAST(network AS BLOB))>256 OR length(CAST(account_id AS BLOB))>256 OR
		COALESCE(length(CAST(link_epoch AS BLOB)),0)>48 OR
		length(CAST(identity_digest AS BLOB))>64 OR length(CAST(closed_at AS BLOB))>64
		THEN 1 ELSE 0 END`

func validateUploadWindowScope(network, accountID string) error {
	if network != "whatsapp" && network != "instagram" && network != "facebook_messenger" {
		return errors.New("invalid local observation window network")
	}
	if len(accountID) == 0 || len(accountID) > 256 || !utf8.ValidString(accountID) || strings.ContainsRune(accountID, '\x00') {
		return errors.New("invalid local observation window account")
	}
	return nil
}

func uploadWindowHex(value string, size int) bool {
	return len(value) == size && strings.Trim(value, "0123456789abcdef") == ""
}

type uploadWindowScanner interface {
	Scan(...any) error
}

func scanUploadWindow(row uploadWindowScanner) (UploadWindow, error) {
	var window UploadWindow
	var connection, network, account, epoch, digest, closed sql.NullString
	var invalid int
	if err := row.Scan(&window.ID, &connection, &network, &account, &epoch,
		&window.AfterSequence, &window.ThroughSequence, &window.MemberCount, &digest, &closed, &invalid); err != nil {
		return UploadWindow{}, err
	}
	window.ConnectionID, window.Network, window.AccountID = connection.String, network.String, account.String
	window.IdentityDigest, window.ClosedAt = digest.String, closed.String
	if epoch.Valid {
		window.LinkEpoch = &epoch.String
	}
	closedAt, err := time.Parse(time.RFC3339Nano, window.ClosedAt)
	if invalid != 0 || window.ID <= 0 || !connection.Valid || !network.Valid || !account.Valid ||
		!digest.Valid || !closed.Valid || !uploadWindowHex(window.ConnectionID, 48) ||
		validateUploadWindowScope(window.Network, window.AccountID) != nil ||
		(window.LinkEpoch != nil && !uploadWindowHex(*window.LinkEpoch, 48)) ||
		window.AfterSequence < 0 || window.ThroughSequence <= window.AfterSequence ||
		window.MemberCount < 1 || window.MemberCount > MaxPageEvents ||
		!uploadWindowHex(window.IdentityDigest, 64) || !utf8.ValidString(window.ClosedAt) ||
		err != nil || closedAt.IsZero() || closedAt.UTC().Format(time.RFC3339Nano) != window.ClosedAt {
		return UploadWindow{}, ErrUploadWindowCoverage
	}
	return window, nil
}

func readUploadWindowMembers(ctx context.Context, txn *sql.Tx, network, accountID string, after, through int64, limit int) ([]UploadWindowMember, error) {
	rows, err := txn.QueryContext(ctx, uploadWindowMembersSQL,
		sql.Named("network", network), sql.Named("account", accountID),
		sql.Named("after", after), sql.Named("through", through), sql.Named("limit", limit))
	if err != nil {
		return nil, fmt.Errorf("read local observation membership: %w", err)
	}
	defer rows.Close()
	members := make([]UploadWindowMember, 0, limit)
	seen := make(map[struct{ kind, eventID string }]struct{}, limit)
	previous := after
	for rows.Next() {
		var member UploadWindowMember
		var eventID, savedNetwork, account, portal, receiver, message, epoch, part, revision sql.NullString
		var invalid int
		if err := rows.Scan(&member.Sequence, &member.Kind, &eventID, &savedNetwork, &account,
			&portal, &receiver, &message, &epoch, &part, &revision, &invalid); err != nil {
			return nil, fmt.Errorf("decode local observation membership: %w", err)
		}
		if invalid != 0 || member.Sequence <= previous || member.Sequence > through ||
			(member.Kind != "event" && member.Kind != "removal") {
			return nil, ErrUploadWindowCoverage
		}
		for _, field := range []sql.NullString{eventID, savedNetwork, account, portal, receiver, message} {
			if !field.Valid || field.String == "" || !utf8.ValidString(field.String) || strings.ContainsRune(field.String, '\x00') {
				return nil, ErrUploadWindowCoverage
			}
		}
		if savedNetwork.String != network || account.String != accountID || receiver.String != accountID ||
			(epoch.Valid && !uploadWindowHex(epoch.String, 48)) ||
			(member.Kind == "event" && (!part.Valid || !revision.Valid)) ||
			(member.Kind == "removal" && (part.Valid || revision.Valid)) {
			return nil, ErrUploadWindowCoverage
		}
		for _, field := range []sql.NullString{part, revision} {
			if field.Valid && (!utf8.ValidString(field.String) || strings.ContainsRune(field.String, '\x00')) {
				return nil, ErrUploadWindowCoverage
			}
		}
		identity := struct{ kind, eventID string }{member.Kind, eventID.String}
		if _, duplicate := seen[identity]; duplicate {
			return nil, ErrUploadWindowCoverage
		}
		seen[identity] = struct{}{}
		member.EventID, member.Network, member.AccountID = eventID.String, savedNetwork.String, account.String
		member.PortalID, member.ReceiverID, member.MessageID = portal.String, receiver.String, message.String
		if epoch.Valid {
			member.LinkEpoch = &epoch.String
		}
		if part.Valid {
			member.PartID = &part.String
		}
		if revision.Valid {
			member.RevisionID = &revision.String
		}
		members = append(members, member)
		previous = member.Sequence
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("finish local observation membership: %w", err)
	}
	return members, nil
}

func digestUploadWindow(window UploadWindow, members []UploadWindowMember) string {
	digest := sha256.New()
	_, _ = digest.Write([]byte("telephone.local-upload-window.v1\x00"))
	var number [8]byte
	writeNumber := func(value int64) {
		binary.BigEndian.PutUint64(number[:], uint64(value))
		_, _ = digest.Write(number[:])
	}
	writeString := func(value *string) {
		if value == nil {
			_, _ = digest.Write([]byte{0})
			return
		}
		_, _ = digest.Write([]byte{1})
		writeNumber(int64(len(*value)))
		_, _ = digest.Write([]byte(*value))
	}
	writeString(&window.ConnectionID)
	writeString(&window.Network)
	writeString(&window.AccountID)
	writeNumber(window.AfterSequence)
	writeNumber(window.ThroughSequence)
	writeNumber(window.MemberCount)
	writeString(window.LinkEpoch)
	for _, member := range members {
		writeNumber(member.Sequence)
		kind := byte(1)
		if member.Kind == "removal" {
			kind = 2
		}
		_, _ = digest.Write([]byte{kind})
		writeString(&member.EventID)
		writeString(&member.Network)
		writeString(&member.AccountID)
		writeString(&member.PortalID)
		writeString(&member.ReceiverID)
		writeString(&member.MessageID)
		writeString(member.PartID)
		writeString(member.RevisionID)
		writeString(member.LinkEpoch)
	}
	return hex.EncodeToString(digest.Sum(nil))
}

func verifyUploadWindow(ctx context.Context, txn *sql.Tx, window UploadWindow) ([]UploadWindowMember, error) {
	members, err := readUploadWindowMembers(ctx, txn, window.Network, window.AccountID,
		window.AfterSequence, window.ThroughSequence, MaxPageEvents+1)
	if err != nil {
		return nil, err
	}
	if int64(len(members)) != window.MemberCount || len(members) == 0 ||
		members[len(members)-1].Sequence != window.ThroughSequence {
		return nil, ErrUploadWindowCoverage
	}
	for _, member := range members {
		if (member.LinkEpoch == nil) != (window.LinkEpoch == nil) ||
			(member.LinkEpoch != nil && *member.LinkEpoch != *window.LinkEpoch) {
			return nil, ErrUploadWindowCoverage
		}
	}
	if digestUploadWindow(window, members) != window.IdentityDigest {
		return nil, ErrUploadWindowCoverage
	}
	return members, nil
}

func (store *Store) OpenUploadWindow(ctx context.Context, network, accountID string, after int64) (*UploadWindow, error) {
	if err := validateUploadWindowScope(network, accountID); err != nil {
		return nil, err
	}
	if after < 0 || !uploadWindowHex(store.connectionID, 48) {
		return nil, errors.New("invalid local observation window cursor or connection")
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin local observation window: %w", err)
	}
	defer txn.Rollback()
	window, _, err := store.openUploadWindowTx(ctx, txn, network, accountID, after)
	if err != nil {
		return nil, err
	}
	if err := txn.Commit(); err != nil {
		return nil, fmt.Errorf("commit local observation window: %w", err)
	}
	return window, nil
}

func (store *Store) openUploadWindowTx(ctx context.Context, txn *sql.Tx, network, accountID string, after int64) (*UploadWindow, []UploadWindowMember, error) {
	window, err := scanUploadWindow(txn.QueryRowContext(ctx, `SELECT `+uploadWindowSummaryColumns+`
		FROM local_upload_window WHERE connection_id=? AND network=? AND account_id=? AND after_sequence=?`,
		store.connectionID, network, accountID, after))
	if err == nil {
		members, err := verifyUploadWindow(ctx, txn, window)
		return &window, members, err
	} else if !errors.Is(err, sql.ErrNoRows) {
		return nil, nil, fmt.Errorf("read prior local observation window: %w", err)
	}
	members, err := readUploadWindowMembers(ctx, txn, network, accountID, after, math.MaxInt64, MaxPageEvents)
	if err != nil {
		return nil, nil, err
	}
	if len(members) == 0 {
		return nil, nil, nil
	}
	epoch := members[0].LinkEpoch
	for index, member := range members {
		if (member.LinkEpoch == nil) != (epoch == nil) ||
			(member.LinkEpoch != nil && *member.LinkEpoch != *epoch) {
			members = members[:index]
			break
		}
	}
	window = UploadWindow{
		ConnectionID: store.connectionID, Network: network, AccountID: accountID, LinkEpoch: epoch,
		AfterSequence: after, ThroughSequence: members[len(members)-1].Sequence,
		MemberCount: int64(len(members)), ClosedAt: time.Now().UTC().Format(time.RFC3339Nano),
	}
	window.IdentityDigest = digestUploadWindow(window, members)
	result, err := txn.ExecContext(ctx, `INSERT INTO local_upload_window
		(connection_id,network,account_id,link_epoch,after_sequence,through_sequence,member_count,identity_digest,closed_at)
		VALUES (?,?,?,?,?,?,?,?,?)`, window.ConnectionID, window.Network, window.AccountID, window.LinkEpoch,
		window.AfterSequence, window.ThroughSequence, window.MemberCount, window.IdentityDigest, window.ClosedAt)
	if err != nil {
		return nil, nil, fmt.Errorf("persist local observation window: %w", err)
	}
	window.ID, err = result.LastInsertId()
	if err != nil || window.ID <= 0 {
		if err != nil {
			return nil, nil, fmt.Errorf("read local observation window ID: %w", err)
		}
		return nil, nil, errors.New("invalid allocated local observation window ID")
	}
	return &window, members, nil
}

func (store *Store) ReadUploadWindow(ctx context.Context, network, accountID string, windowID int64) (UploadWindow, []UploadWindowMember, error) {
	if err := validateUploadWindowScope(network, accountID); err != nil {
		return UploadWindow{}, nil, err
	}
	if windowID <= 0 || !uploadWindowHex(store.connectionID, 48) {
		return UploadWindow{}, nil, errors.New("invalid local observation window ID or connection")
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return UploadWindow{}, nil, fmt.Errorf("begin local observation window read: %w", err)
	}
	defer txn.Rollback()
	window, err := scanUploadWindow(txn.QueryRowContext(ctx, `SELECT `+uploadWindowSummaryColumns+`
		FROM local_upload_window WHERE connection_id=? AND network=? AND account_id=? AND window_id=?`,
		store.connectionID, network, accountID, windowID))
	if errors.Is(err, sql.ErrNoRows) {
		return UploadWindow{}, nil, ErrUploadWindowMissing
	} else if err != nil {
		return UploadWindow{}, nil, fmt.Errorf("read local observation window: %w", err)
	}
	members, err := verifyUploadWindow(ctx, txn, window)
	if err != nil {
		return UploadWindow{}, nil, err
	}
	if err := txn.Commit(); err != nil {
		return UploadWindow{}, nil, fmt.Errorf("finish local observation window read: %w", err)
	}
	return window, members, nil
}

func (store *Store) ListUploadWindows(ctx context.Context, network, accountID string, afterWindowID int64, limit int) ([]UploadWindow, error) {
	if err := validateUploadWindowScope(network, accountID); err != nil {
		return nil, err
	}
	if afterWindowID < 0 || limit < 1 || limit > MaxPageEvents || !uploadWindowHex(store.connectionID, 48) {
		return nil, errors.New("invalid local observation recovery cursor or limit")
	}
	rows, err := store.db.QueryContext(ctx, `SELECT `+uploadWindowSummaryColumns+`
		FROM local_upload_window WHERE connection_id=? AND network=? AND account_id=? AND window_id>?
		ORDER BY window_id LIMIT ?`, store.connectionID, network, accountID, afterWindowID, limit)
	if err != nil {
		return nil, fmt.Errorf("list local observation windows: %w", err)
	}
	defer rows.Close()
	windows := make([]UploadWindow, 0, limit)
	for rows.Next() {
		window, err := scanUploadWindow(rows)
		if err != nil {
			return nil, fmt.Errorf("decode local observation recovery: %w", err)
		}
		if window.ID <= afterWindowID {
			return nil, ErrUploadWindowCoverage
		}
		windows = append(windows, window)
		afterWindowID = window.ID
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("finish local observation recovery: %w", err)
	}
	return windows, nil
}
