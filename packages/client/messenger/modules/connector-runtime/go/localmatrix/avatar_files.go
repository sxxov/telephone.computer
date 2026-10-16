package localmatrix

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
)

// Avatars a source gives only as a download (M3f). mautrix-meta's wrapAvatar
// (Messenger and Instagram) hands bridgev2 {ID, Get}: a signed CDN address
// inside a closure, with no direct media handle. bridgev2 calls Get when the
// avatar's ID changes and uploads the picture (UploadMedia), and does not
// call it again while the ID holds. The address cannot be kept for a later
// screen read, because nothing outside the closure can read it and it stops
// working within days. So the adapter keeps the picture itself, once per
// change, in a file of a private directory (never in the database), under a
// media ID made from the picture's digest, and the app reads it like any
// other handle (OpenAvatar).

// avatarMediaTag starts the media ID of a kept avatar. The sources' own media
// IDs start with a small type byte (metaid.DirectMediaType 2 to 6, waid's
// types), never 0xff.
const avatarMediaTag byte = 0xff

// avatarMediaID names a kept picture by its digest, so equal pictures share
// one file and one handle.
func avatarMediaID(sum [sha256.Size]byte) networkid.MediaID {
	return append(networkid.MediaID{avatarMediaTag}, sum[:]...)
}

// KeepAvatarsIn lets the connector keep the pictures of avatars that sources
// give as downloads in dir, a private directory the caller made, and removes
// what a crash left half written. A picture of more than maxBytes is
// refused, since the app could never read it. Call it before the bridge
// starts.
func (connector *Connector) KeepAvatarsIn(dir string, maxBytes int64) error {
	partial, err := filepath.Glob(filepath.Join(dir, "avatar-*"))
	if err != nil {
		return fmt.Errorf("list unfinished avatar files: %w", err)
	}
	for _, path := range partial {
		if err := os.Remove(path); err != nil {
			return fmt.Errorf("remove unfinished avatar file: %w", err)
		}
	}
	connector.avatarDir, connector.avatarMaxBytes = dir, maxBytes
	return nil
}

// keepAvatar stores one avatar picture and returns its handle.
func (connector *Connector) keepAvatar(ctx context.Context, data []byte) (id.ContentURIString, error) {
	if len(data) == 0 || int64(len(data)) > connector.avatarMaxBytes {
		return "", errors.New("avatar picture is empty or exceeds the bound")
	}
	sum := sha256.Sum256(data)
	path := filepath.Join(connector.avatarDir, hex.EncodeToString(sum[:]))
	connector.avatarMu.Lock()
	defer connector.avatarMu.Unlock()
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		if err := writeAvatarFile(connector.avatarDir, path, data); err != nil {
			return "", err
		}
	} else if err != nil {
		return "", fmt.Errorf("check kept avatar: %w", err)
	} else if err := touchAvatarFile(path); err != nil {
		return "", err
	}
	return connector.GenerateContentURI(ctx, avatarMediaID(sum))
}

// touchAvatarFile marks a picture just kept again, so a sweep that finds it
// still unused leaves it for its grace period (SweepAvatars).
func touchAvatarFile(path string) error {
	now := time.Now()
	if err := os.Chtimes(path, now, now); err != nil {
		return fmt.Errorf("touch kept avatar: %w", err)
	}
	return nil
}

// writeAvatarFile writes data to path as one step, so a read never finds a
// part of a picture.
func writeAvatarFile(dir, path string, data []byte) error {
	file, err := os.CreateTemp(dir, "avatar-*")
	if err != nil {
		return fmt.Errorf("create avatar file: %w", err)
	}
	_, err = file.Write(data)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(file.Name(), path)
	}
	if err != nil {
		_ = os.Remove(file.Name())
		return fmt.Errorf("keep avatar file: %w", err)
	}
	return nil
}

// OpenAvatar opens the picture kept for a media ID that UploadMedia made, and
// says how large it is. ok is false for any other media ID. The caller closes
// the file.
func (connector *Connector) OpenAvatar(mediaID networkid.MediaID) (file *os.File, size int64, ok bool, err error) {
	if connector.avatarDir == "" || len(mediaID) != 1+sha256.Size || mediaID[0] != avatarMediaTag {
		return nil, 0, false, nil
	}
	file, err = os.Open(filepath.Join(connector.avatarDir, hex.EncodeToString(mediaID[1:])))
	if err != nil {
		return nil, 0, true, fmt.Errorf("open kept avatar: %w", err)
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return nil, 0, true, fmt.Errorf("measure kept avatar: %w", err)
	}
	return file, info.Size(), true, nil
}

// keptAvatarName is the name of a finished picture: its digest. A picture
// still being written (writeAvatarFile) has a temporary name and is not one.
var keptAvatarName = regexp.MustCompile(`^[0-9a-f]{64}$`)

// AvatarSweep is what one sweep removed.
type AvatarSweep struct {
	Files int
	Bytes int64
}

// SweepAvatars removes the kept pictures that nothing uses any more (M3f
// keeps one file for each avatar change). A picture is in use while a ghost
// or portal row, a local profile or a room's avatar state names its handle.
// One kept less than grace ago stays: bridgev2 saves a handle in its row
// just after the adapter keeps the picture. Call it once the bridge's tables
// exist.
func (connector *Connector) SweepAvatars(ctx context.Context, grace time.Duration) (AvatarSweep, error) {
	var sweep AvatarSweep
	if connector.avatarDir == "" {
		return sweep, nil
	}
	used, err := connector.usedAvatarFiles(ctx)
	if err != nil {
		return sweep, err
	}
	entries, err := os.ReadDir(connector.avatarDir)
	if err != nil {
		return sweep, fmt.Errorf("list kept avatars: %w", err)
	}
	cutoff := time.Now().Add(-grace)
	connector.avatarMu.Lock()
	defer connector.avatarMu.Unlock()
	for _, entry := range entries {
		if !keptAvatarName.MatchString(entry.Name()) || used[entry.Name()] {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() || info.ModTime().After(cutoff) {
			continue
		}
		if err := os.Remove(filepath.Join(connector.avatarDir, entry.Name())); err != nil {
			return sweep, fmt.Errorf("remove unused avatar: %w", err)
		}
		sweep.Files++
		sweep.Bytes += info.Size()
	}
	return sweep, nil
}

// usedAvatarFiles names the kept pictures the database still uses: the
// digests of the media IDs behind the avatar handles that rows hold.
func (connector *Connector) usedAvatarFiles(ctx context.Context) (map[string]bool, error) {
	db := connector.store.db
	rows, err := db.QueryContext(ctx, `
		SELECT avatar_mxc FROM ghost WHERE avatar_mxc <> ''
		UNION SELECT avatar_mxc FROM portal WHERE avatar_mxc <> ''
		UNION SELECT avatar_uri FROM local_profile WHERE avatar_uri <> ''
		UNION SELECT json_extract(content, '$.url') FROM local_room_state
			WHERE event_type = 'm.room.avatar' AND json_extract(content, '$.url') <> ''`)
	if err != nil {
		return nil, fmt.Errorf("list avatar handles in use: %w", err)
	}
	handles := map[string]bool{}
	prefix := "mxc://" + ServerName + "/"
	for rows.Next() {
		var uri string
		if err := rows.Scan(&uri); err != nil {
			_ = rows.Close()
			return nil, fmt.Errorf("read avatar handle: %w", err)
		}
		handles[strings.TrimPrefix(uri, prefix)] = true
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("list avatar handles in use: %w", err)
	}
	kept, err := db.QueryContext(ctx, `SELECT handle, media_id FROM local_media
		WHERE length(media_id) = ? AND substr(media_id, 1, 1) = ?`, 1+sha256.Size, []byte{avatarMediaTag})
	if err != nil {
		return nil, fmt.Errorf("list kept avatar handles: %w", err)
	}
	used := map[string]bool{}
	for kept.Next() {
		var handle string
		var mediaID []byte
		if err := kept.Scan(&handle, &mediaID); err != nil {
			_ = kept.Close()
			return nil, fmt.Errorf("read kept avatar handle: %w", err)
		}
		if handles[handle] {
			used[hex.EncodeToString(mediaID[1:])] = true
		}
	}
	if err := errors.Join(kept.Err(), kept.Close()); err != nil {
		return nil, fmt.Errorf("list kept avatar handles: %w", err)
	}
	return used, nil
}
