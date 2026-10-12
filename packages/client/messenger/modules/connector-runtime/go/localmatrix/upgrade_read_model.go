package localmatrix

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"time"

	"go.mau.fi/util/dbutil"
)

const readModelUpgradeFile = "upgrades/017-read-model.sql"

// sqlUpgradeFiles hides the SQL file that a Go upgrade runs itself, so dbutil
// does not register it a second time.
type sqlUpgradeFiles struct {
	embed.FS
	hidden string
}

func (files sqlUpgradeFiles) ReadDir(name string) ([]fs.DirEntry, error) {
	entries, err := files.FS.ReadDir(name)
	if err != nil {
		return nil, err
	}
	kept := make([]fs.DirEntry, 0, len(entries))
	for _, entry := range entries {
		if name+"/"+entry.Name() != files.hidden {
			kept = append(kept, entry)
		}
	}
	return kept, nil
}

// The upgrade runs in one ordinary transaction with foreign keys deferred to
// its commit: renamed parent and child keys must agree only once all are
// rewritten. (dbutil's foreign-keys-off mode never releases the connection it
// takes, which deadlocks the single-connection writer.)
var readModelUpgrade = dbutil.WrapUpgrade(16, 17, 0,
	"Add the native read model and rename local identifiers to telephone.computer",
	dbutil.TxnModeOn, upgradeReadModel)

type renameRule int

const (
	renameSuffix renameRule = iota // "<local part>:<server name>"
	renameMedia                    // "mxc://<server name>/<handle>"
	renameJSON                     // JSON text that embeds either form
)

// renamedColumns lists every column that stores a local Matrix identifier:
// the local tables, mautrix bridgev2 v0.31.0 and the pinned WhatsApp and Meta
// connectors. Bridge IDs are found by column name instead.
var renamedColumns = []struct {
	table, column string
	rule          renameRule
}{
	{"local_event", "event_id", renameSuffix}, {"local_event", "media_handle", renameMedia},
	{"local_room", "room_id", renameSuffix}, {"local_room", "read_event_id", renameSuffix},
	{"local_room_state", "room_id", renameSuffix}, {"local_room_state", "event_id", renameSuffix},
	{"local_room_state", "content", renameJSON},
	{"local_room_member", "room_id", renameSuffix}, {"local_room_member", "user_id", renameSuffix},
	{"local_room_tag", "room_id", renameSuffix},
	{"local_profile", "user_id", renameSuffix}, {"local_profile", "avatar_uri", renameMedia},
	{"local_source_evidence", "event_id", renameSuffix},
	{"local_message_removal", "event_id", renameSuffix},
	{"local_account_lineage", "owner_id", renameSuffix},
	{"local_send_outbox", "echo_event_id", renameSuffix},
	{"local_paid_prep_member", "event_id", renameSuffix},
	{"local_paid_upload_member", "event_id", renameSuffix},
	{"user", "mxid", renameSuffix}, {"user", "management_room", renameSuffix},
	{"user_login", "user_mxid", renameSuffix}, {"user_login", "space_room", renameSuffix},
	{"user_login", "remote_profile", renameJSON}, {"user_login", "metadata", renameJSON},
	{"portal", "mxid", renameSuffix}, {"portal", "avatar_mxc", renameMedia},
	{"portal", "cap_state", renameJSON}, {"portal", "metadata", renameJSON},
	{"ghost", "avatar_mxc", renameMedia}, {"ghost", "extra_profile", renameJSON}, {"ghost", "metadata", renameJSON},
	{"message", "mxid", renameSuffix}, {"message", "sender_mxid", renameSuffix}, {"message", "metadata", renameJSON},
	{"reaction", "mxid", renameSuffix}, {"reaction", "sender_mxid", renameSuffix}, {"reaction", "metadata", renameJSON},
	{"disappearing_message", "mx_room", renameSuffix}, {"disappearing_message", "mxid", renameSuffix},
	{"user_portal", "user_mxid", renameSuffix},
	{"public_media", "mxc", renameMedia},
	{"kv_store", "value", renameJSON},
	{"whatsapp_poll_option_id", "msg_mxid", renameSuffix},
	{"meta_instagram_login_device", "user_mxid", renameSuffix},
}

func renameExpression(column string, rule renameRule) (string, string) {
	const suffix = ":" + legacyServerName
	const media = "mxc://" + legacyServerName + "/"
	switch rule {
	case renameSuffix:
		return fmt.Sprintf(`substr(%s, 1, length(%s) - %d) || ':%s'`, column, column, len(suffix), ServerName),
			fmt.Sprintf(`%s GLOB '*%s'`, column, suffix)
	case renameMedia:
		return fmt.Sprintf(`'mxc://%s/' || substr(%s, %d)`, ServerName, column, len(media)+1),
			fmt.Sprintf(`%s GLOB '%s*'`, column, media)
	default:
		return fmt.Sprintf(`replace(replace(%s, '%s"', ':%s"'), '%s', 'mxc://%s/')`, column, suffix, ServerName, media, ServerName),
			fmt.Sprintf(`%s GLOB '*%s*'`, column, legacyServerName)
	}
}

func upgradeReadModel(ctx context.Context, db *dbutil.Database) error {
	if _, err := db.Exec(ctx, `PRAGMA defer_foreign_keys = ON`); err != nil {
		return fmt.Errorf("defer upgrade 017 foreign keys: %w", err)
	}
	script, err := localUpgradeFiles.ReadFile(readModelUpgradeFile)
	if err != nil {
		return fmt.Errorf("read upgrade 017: %w", err)
	}
	if _, err := db.Exec(ctx, string(script)); err != nil {
		return fmt.Errorf("apply upgrade 017 schema: %w", err)
	}
	if err := renameBridgeIDs(ctx, db); err != nil {
		return err
	}
	for _, item := range renamedColumns {
		exists, err := columnExists(ctx, db, item.table, item.column)
		if err != nil || !exists {
			if err != nil {
				return err
			}
			continue
		}
		column := `"` + item.column + `"`
		value, match := renameExpression(column, item.rule)
		query := fmt.Sprintf(`UPDATE "%s" SET %s = %s WHERE typeof(%s) = 'text' AND %s`, item.table, column, value, column, match)
		if _, err := db.Exec(ctx, query); err != nil {
			return fmt.Errorf("rename identifiers in %s.%s: %w", item.table, item.column, err)
		}
	}
	if err := fillChatRegistry(ctx, db); err != nil {
		return err
	}
	return reprojectHistoryNotices(ctx, db)
}

func columnExists(ctx context.Context, db *dbutil.Database, table, column string) (bool, error) {
	var exists bool
	err := db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master AS m JOIN pragma_table_info(m.name) AS c
		WHERE m.type = 'table' AND m.name = ? AND c.name = ?)`, table, column).Scan(&exists)
	if err != nil {
		return false, fmt.Errorf("inspect %s.%s: %w", table, column, err)
	}
	return exists, nil
}

// renameBridgeIDs renames telephone-<network> to telephone-computer-<network>
// in every bridge_id and relay_bridge_id column, whichever tables exist.
func renameBridgeIDs(ctx context.Context, db *dbutil.Database) error {
	rows, err := db.Query(ctx, `SELECT m.name, c.name FROM sqlite_master AS m JOIN pragma_table_info(m.name) AS c
		WHERE m.type = 'table' AND c.name IN ('bridge_id', 'relay_bridge_id') ORDER BY m.name, c.name`)
	if err != nil {
		return fmt.Errorf("find bridge ID columns: %w", err)
	}
	var columns [][2]string
	for rows.Next() {
		var table, column string
		if err := rows.Scan(&table, &column); err != nil {
			return errors.Join(fmt.Errorf("read bridge ID column: %w", err), rows.Close())
		}
		columns = append(columns, [2]string{table, column})
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return fmt.Errorf("find bridge ID columns: %w", err)
	}
	for _, item := range columns {
		query := fmt.Sprintf(`UPDATE "%s" SET "%s" = '%s' || substr("%s", %d)
			WHERE "%s" IN ('%swhatsapp', '%sinstagram', '%sfacebook_messenger')`,
			item[0], item[1], bridgeIDPrefix, item[1], len(legacyBridgeIDPrefix)+1,
			item[1], legacyBridgeIDPrefix, legacyBridgeIDPrefix, legacyBridgeIDPrefix)
		if _, err := db.Exec(ctx, query); err != nil {
			return fmt.Errorf("rename bridge IDs in %s.%s: %w", item[0], item[1], err)
		}
	}
	return nil
}

// fillChatRegistry gives every chat that already has a local event its chat key.
func fillChatRegistry(ctx context.Context, db *dbutil.Database) error {
	rows, err := db.Query(ctx, `SELECT DISTINCT network, account_id, portal_id FROM local_event
		WHERE receiver_id = account_id AND network IN ('whatsapp', 'instagram', 'facebook_messenger')`)
	if err != nil {
		return fmt.Errorf("list local chats: %w", err)
	}
	var chats [][3]string
	for rows.Next() {
		var chat [3]string
		if err := rows.Scan(&chat[0], &chat[1], &chat[2]); err != nil {
			return errors.Join(fmt.Errorf("read local chat: %w", err), rows.Close())
		}
		chats = append(chats, chat)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return fmt.Errorf("list local chats: %w", err)
	}
	for _, chat := range chats {
		_, err := db.Exec(ctx, `INSERT OR IGNORE INTO local_chat(chat_key,network,account_id,portal_id,receiver_id,room_id)
			VALUES (?,?,?,?,?,?)`, ChatKey(chat[0], chat[1], chat[2]), chat[0], chat[1], chat[2], chat[1],
			localRoomID(chat[0], chat[2], chat[1]))
		if err != nil {
			return fmt.Errorf("register local chat: %w", err)
		}
	}
	return nil
}

// reprojectHistoryNotices recomputes each retained notice's replay digest and
// byte budget, which cover the renamed owner ID.
func reprojectHistoryNotices(ctx context.Context, db *dbutil.Database) error {
	rows, err := db.Query(ctx, `SELECT id, account_id, link_epoch, capture_generation, source_notification_id,
		direct_path, media_key, file_sha256, file_enc_sha256, enc_handle, file_length, sync_type, chunk_order,
		progress, oldest_message_seconds, original_message_id, observed_at FROM local_whatsapp_history_notice`)
	if err != nil {
		return fmt.Errorf("read history notices: %w", err)
	}
	type reprojected struct {
		id     int64
		digest [32]byte
		size   int64
	}
	var updates []reprojected
	for rows.Next() {
		var id int64
		notice, err := scanHistoryNotice(rows, &id)
		if err != nil {
			return errors.Join(err, rows.Close())
		}
		digest, size, _, err := whatsAppHistoryProjection(notice)
		if err != nil {
			return errors.Join(fmt.Errorf("reproject history notice: %w", err), rows.Close())
		}
		updates = append(updates, reprojected{id, digest, size})
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return fmt.Errorf("read history notices: %w", err)
	}
	for _, update := range updates {
		if _, err := db.Exec(ctx, `UPDATE local_whatsapp_history_notice SET projection_sha256 = ?, metadata_bytes = ? WHERE id = ?`,
			update.digest[:], update.size, update.id); err != nil {
			return fmt.Errorf("update history notice projection: %w", err)
		}
	}
	return nil
}

func scanHistoryNotice(rows interface{ Scan(...any) error }, id *int64) (WhatsAppHistoryObservation, error) {
	var notice WhatsAppHistoryObservation
	var mediaKey, fileSHA256, fileEncSHA256 []byte
	var fileLength sql.NullInt64
	var chunkOrder, progress sql.NullInt64
	var oldest sql.NullInt64
	var encHandle, originalMessageID sql.NullString
	var observed string
	err := rows.Scan(id, &notice.AccountID, &notice.LinkEpoch, &notice.CaptureGeneration, &notice.SourceNotificationID,
		&notice.DirectPath, &mediaKey, &fileSHA256, &fileEncSHA256, &encHandle, &fileLength, &notice.SyncType,
		&chunkOrder, &progress, &oldest, &originalMessageID, &observed)
	if err != nil {
		return notice, fmt.Errorf("read history notice: %w", err)
	}
	if len(mediaKey) != 32 || len(fileSHA256) != 32 || len(fileEncSHA256) != 32 {
		return notice, ErrWhatsAppHistoryMetadata
	}
	copy(notice.MediaKey[:], mediaKey)
	copy(notice.FileSHA256[:], fileSHA256)
	copy(notice.FileEncSHA256[:], fileEncSHA256)
	if encHandle.Valid {
		notice.EncHandle = &encHandle.String
	}
	if originalMessageID.Valid {
		notice.OriginalMessageID = &originalMessageID.String
	}
	if fileLength.Valid {
		value := uint64(fileLength.Int64)
		notice.FileLength = &value
	}
	for _, item := range []struct {
		source sql.NullInt64
		target **uint32
	}{{chunkOrder, &notice.ChunkOrder}, {progress, &notice.Progress}} {
		if item.source.Valid {
			value := uint32(item.source.Int64)
			*item.target = &value
		}
	}
	if oldest.Valid {
		notice.OldestMessageSeconds = &oldest.Int64
	}
	notice.ObservedAt, err = time.Parse(whatsAppHistoryTimeLayout, observed)
	if err != nil {
		return notice, fmt.Errorf("read history notice time: %w", err)
	}
	return notice, nil
}
