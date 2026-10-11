package localmatrix

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"errors"
	"math"
	"strings"
	"time"
	"unicode/utf8"
)

const maxWhatsAppHistoryRows = 64
const maxWhatsAppHistoryBytes = 4_194_304
const maxWhatsAppHistoryNoticeBytes = 65_536
const whatsAppHistoryTimeLayout = "2006-01-02T15:04:05.000000000Z"

var ErrWhatsAppHistoryMetadata = errors.New("WhatsApp history metadata unavailable")

type WhatsAppHistoryScope struct {
	AccountID, LinkEpoch string
	CaptureGeneration    int64
}

type WhatsAppHistoryObservation struct {
	WhatsAppHistoryScope
	SourceNotificationID, DirectPath    string
	MediaKey, FileSHA256, FileEncSHA256 [32]byte
	EncHandle                           *string
	FileLength                          *uint64
	SyncType                            int32
	ChunkOrder, Progress                *uint32
	OldestMessageSeconds                *int64
	OriginalMessageID                   *string
	ObservedAt                          time.Time
}

type WhatsAppHistoryGapReason string

const (
	WhatsAppHistoryGapInlinePayload     WhatsAppHistoryGapReason = "inline_payload"
	WhatsAppHistoryGapInvalidMetadata   WhatsAppHistoryGapReason = "invalid_metadata"
	WhatsAppHistoryGapMetadataOverLimit WhatsAppHistoryGapReason = "metadata_over_limit"
)

type WhatsAppHistoryOutcome string

const (
	WhatsAppHistoryStored    WhatsAppHistoryOutcome = "stored"
	WhatsAppHistoryDuplicate WhatsAppHistoryOutcome = "duplicate"
	WhatsAppHistoryKnownGap  WhatsAppHistoryOutcome = "known_gap"
	WhatsAppHistoryConflict  WhatsAppHistoryOutcome = "conflict"
)

func (store *Store) ReadWhatsAppHistoryEpoch(ctx context.Context, accountID string) (string, error) {
	txn, err := store.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return "", err
	}
	defer txn.Rollback()
	epoch, err := store.ReadWhatsAppPreparationEpoch(ctx, txn, accountID)
	if err != nil {
		return "", err
	}
	if err := txn.Commit(); err != nil {
		return "", err
	}
	return epoch, nil
}

func validWhatsAppHistoryScope(scope WhatsAppHistoryScope) bool {
	return preparationText(scope.AccountID, 256) && uploadWindowHex(scope.LinkEpoch, 48) && scope.CaptureGeneration > 0
}

// This is the canonical replay preimage and the selected storage-byte budget.
// It contains only the owned metadata projection, never a source payload.
func whatsAppHistoryProjection(notice WhatsAppHistoryObservation) ([32]byte, int64, string, error) {
	if !validWhatsAppHistoryScope(notice.WhatsAppHistoryScope) || notice.SyncType < 0 || notice.SyncType > 6 ||
		notice.ObservedAt.Year() < 1 || notice.ObservedAt.Year() > 9999 ||
		(notice.FileLength != nil && (*notice.FileLength == 0 || *notice.FileLength > 8_388_608)) {
		return [32]byte{}, 0, "", ErrWhatsAppHistoryMetadata
	}
	for _, field := range []struct {
		text  string
		bound int
	}{
		{notice.SourceNotificationID, 256}, {notice.DirectPath, 2048},
	} {
		if len(field.text) > field.bound || field.text == "" || !utf8.ValidString(field.text) || strings.ContainsRune(field.text, '\x00') {
			return [32]byte{}, 0, "", ErrWhatsAppHistoryMetadata
		}
	}
	if notice.EncHandle != nil && (len(*notice.EncHandle) > 512 || !utf8.ValidString(*notice.EncHandle) || strings.ContainsRune(*notice.EncHandle, '\x00')) {
		return [32]byte{}, 0, "", ErrWhatsAppHistoryMetadata
	}
	if notice.OriginalMessageID != nil && (len(*notice.OriginalMessageID) > 256 || !utf8.ValidString(*notice.OriginalMessageID) || strings.ContainsRune(*notice.OriginalMessageID, '\x00')) {
		return [32]byte{}, 0, "", ErrWhatsAppHistoryMetadata
	}
	observed := notice.ObservedAt.UTC().Format(whatsAppHistoryTimeLayout)
	if len(observed) != 30 {
		return [32]byte{}, 0, "", ErrWhatsAppHistoryMetadata
	}
	metadataBytes := int64(128 + 40 + 12 + len("whatsapp") + len(OwnerID) + len(notice.AccountID) +
		len(notice.LinkEpoch) + len(notice.SourceNotificationID) + len(notice.DirectPath) + len(observed) + len("pending"))
	if notice.EncHandle != nil {
		metadataBytes += int64(len(*notice.EncHandle))
	}
	if notice.OriginalMessageID != nil {
		metadataBytes += int64(len(*notice.OriginalMessageID))
	}
	if metadataBytes > maxWhatsAppHistoryNoticeBytes {
		return [32]byte{}, 0, "", ErrWhatsAppHistoryMetadata
	}
	hash := sha256.New()
	hash.Write([]byte("wa-history-notice-v1"))
	var width [8]byte
	writeBytes := func(value []byte) {
		binary.BigEndian.PutUint32(width[:4], uint32(len(value)))
		hash.Write(width[:4])
		hash.Write(value)
	}
	writeOptionalText := func(value *string) {
		if value == nil {
			hash.Write([]byte{0})
			return
		}
		hash.Write([]byte{1})
		writeBytes([]byte(*value))
	}
	for _, value := range []string{"whatsapp", string(OwnerID), notice.AccountID, notice.LinkEpoch, notice.SourceNotificationID, notice.DirectPath} {
		writeBytes([]byte(value))
	}
	writeBytes(notice.MediaKey[:])
	writeBytes(notice.FileSHA256[:])
	writeBytes(notice.FileEncSHA256[:])
	writeOptionalText(notice.EncHandle)
	if notice.FileLength == nil {
		hash.Write([]byte{0})
	} else {
		hash.Write([]byte{1})
		binary.BigEndian.PutUint64(width[:], *notice.FileLength)
		hash.Write(width[:])
	}
	binary.BigEndian.PutUint32(width[:4], uint32(notice.SyncType))
	hash.Write(width[:4])
	for _, value := range []*uint32{notice.ChunkOrder, notice.Progress} {
		if value == nil {
			hash.Write([]byte{0})
		} else {
			hash.Write([]byte{1})
			binary.BigEndian.PutUint32(width[:4], *value)
			hash.Write(width[:4])
		}
	}
	if notice.OldestMessageSeconds == nil {
		hash.Write([]byte{0})
	} else {
		hash.Write([]byte{1})
		binary.BigEndian.PutUint64(width[:], uint64(*notice.OldestMessageSeconds))
		hash.Write(width[:])
	}
	writeOptionalText(notice.OriginalMessageID)
	var digest [32]byte
	copy(digest[:], hash.Sum(nil))
	return digest, metadataBytes, observed, nil
}

// The bounded scan is account-global, including any retained link epochs.
func whatsAppHistoryQuota(ctx context.Context, txn *sql.Tx, accountID string) (int, int64, error) {
	rows, err := txn.QueryContext(ctx, `SELECT metadata_bytes FROM local_whatsapp_history_notice
		WHERE network='whatsapp' AND account_id=? ORDER BY id LIMIT 65`, accountID)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()
	count, total := 0, int64(0)
	for rows.Next() {
		count++
		if count > maxWhatsAppHistoryRows {
			return 0, 0, ErrWhatsAppHistoryMetadata
		}
		var size int64
		if err := rows.Scan(&size); err != nil {
			return 0, 0, err
		}
		if size < 1 || size > maxWhatsAppHistoryNoticeBytes || total > math.MaxInt64-size {
			return 0, 0, ErrWhatsAppHistoryMetadata
		}
		total += size
	}
	if err := rows.Err(); err != nil {
		return 0, 0, err
	}
	if total > maxWhatsAppHistoryBytes {
		return 0, 0, ErrWhatsAppHistoryMetadata
	}
	return count, total, nil
}

func incrementWhatsAppHistoryGap(ctx context.Context, txn *sql.Tx, scope WhatsAppHistoryScope, reason, observed string) error {
	_, err := txn.ExecContext(ctx, `INSERT INTO local_whatsapp_history_gap
		(network,account_id,link_epoch,reason,observed_count,count_overflow,first_observed_at,last_observed_at)
		VALUES('whatsapp',?,?,?,1,0,?,?) ON CONFLICT(network,account_id,link_epoch,reason) DO UPDATE SET
		observed_count=CASE WHEN observed_count=9223372036854775807 THEN observed_count ELSE observed_count+1 END,
		count_overflow=CASE WHEN observed_count=9223372036854775807 THEN 1 ELSE count_overflow END,
		last_observed_at=excluded.last_observed_at`, scope.AccountID, scope.LinkEpoch, reason, observed, observed)
	return err
}

func (store *Store) RecordWhatsAppHistoryGap(ctx context.Context, scope WhatsAppHistoryScope, reason WhatsAppHistoryGapReason, observedAt time.Time) error {
	if !validWhatsAppHistoryScope(scope) || observedAt.UTC().Year() < 1 || observedAt.UTC().Year() > 9999 ||
		(reason != WhatsAppHistoryGapInlinePayload && reason != WhatsAppHistoryGapInvalidMetadata && reason != WhatsAppHistoryGapMetadataOverLimit) {
		return ErrWhatsAppHistoryMetadata
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer txn.Rollback()
	epoch, err := store.ReadWhatsAppPreparationEpoch(ctx, txn, scope.AccountID)
	if err != nil || epoch != scope.LinkEpoch {
		return ErrWhatsAppHistoryMetadata
	}
	if _, _, err := whatsAppHistoryQuota(ctx, txn, scope.AccountID); err != nil {
		return err
	}
	if err := incrementWhatsAppHistoryGap(ctx, txn, scope, string(reason), observedAt.UTC().Format(whatsAppHistoryTimeLayout)); err != nil {
		return err
	}
	return txn.Commit()
}

func (store *Store) EnqueueWhatsAppHistoryNotice(ctx context.Context, notice WhatsAppHistoryObservation) (WhatsAppHistoryOutcome, error) {
	digest, size, observed, err := whatsAppHistoryProjection(notice)
	if err != nil {
		return "", err
	}
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer txn.Rollback()
	epoch, err := store.ReadWhatsAppPreparationEpoch(ctx, txn, notice.AccountID)
	if err != nil || epoch != notice.LinkEpoch {
		return "", ErrWhatsAppHistoryMetadata
	}
	var saved []byte
	err = txn.QueryRowContext(ctx, `SELECT CASE WHEN length(projection_sha256)=32 THEN projection_sha256 END
		FROM local_whatsapp_history_notice WHERE network='whatsapp' AND account_id=? AND link_epoch=? AND source_notification_id=?`,
		notice.AccountID, notice.LinkEpoch, notice.SourceNotificationID).Scan(&saved)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	count, total, quotaErr := whatsAppHistoryQuota(ctx, txn, notice.AccountID)
	if quotaErr != nil {
		return "", quotaErr
	}
	outcome := WhatsAppHistoryStored
	if err == nil {
		if len(saved) != 32 {
			return "", ErrWhatsAppHistoryMetadata
		}
		outcome = WhatsAppHistoryDuplicate
		if !bytes.Equal(saved, digest[:]) {
			outcome = WhatsAppHistoryConflict
			if err := incrementWhatsAppHistoryGap(ctx, txn, notice.WhatsAppHistoryScope, "identity_conflict", observed); err != nil {
				return "", err
			}
		}
	} else if count == maxWhatsAppHistoryRows || size > maxWhatsAppHistoryBytes-total {
		outcome = WhatsAppHistoryKnownGap
		if err := incrementWhatsAppHistoryGap(ctx, txn, notice.WhatsAppHistoryScope, "queue_full", observed); err != nil {
			return "", err
		}
	} else {
		_, err = txn.ExecContext(ctx, `INSERT INTO local_whatsapp_history_notice
			(network,owner_id,account_id,link_epoch,capture_generation,source_notification_id,direct_path,media_key,file_sha256,file_enc_sha256,
			enc_handle,file_length,sync_type,chunk_order,progress,oldest_message_seconds,original_message_id,metadata_bytes,projection_sha256,observed_at,state)
			VALUES('whatsapp',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending')`, OwnerID, notice.AccountID, notice.LinkEpoch, notice.CaptureGeneration,
			notice.SourceNotificationID, notice.DirectPath, notice.MediaKey[:], notice.FileSHA256[:], notice.FileEncSHA256[:],
			notice.EncHandle, notice.FileLength, notice.SyncType, notice.ChunkOrder, notice.Progress, notice.OldestMessageSeconds,
			notice.OriginalMessageID, size, digest[:], observed)
		if err != nil {
			return "", err
		}
	}
	if err := txn.Commit(); err != nil {
		return "", err
	}
	return outcome, nil
}
