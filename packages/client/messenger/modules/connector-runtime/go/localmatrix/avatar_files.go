package localmatrix

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"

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
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		if err := writeAvatarFile(connector.avatarDir, path, data); err != nil {
			return "", err
		}
	} else if err != nil {
		return "", fmt.Errorf("check kept avatar: %w", err)
	}
	return connector.GenerateContentURI(ctx, avatarMediaID(sum))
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
