package mobile

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
	"maunium.net/go/mautrix/mediaproxy"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// Attachments for the sync service (P2-11): a message's media is fetched
// from the source on demand (C59), held in memory for one stream, and never
// written to the local database.

// attachmentCache empties and returns the directory where a source connector
// may write an attachment while it is fetched: <connector directory>/
// attachments/<network>. It sits inside the directory the native layer
// protects, so its files take the database's iOS protection class and backup
// exclusion, or stay in Android's no-backup storage (C59, C102). Files are
// removed once read; emptying it here drops any a crash left behind.
func attachmentCache(protectedPath, network string) (string, error) {
	root := filepath.Join(filepath.Dir(protectedPath), "attachments")
	directory := filepath.Join(root, network)
	if err := os.RemoveAll(directory); err != nil {
		return "", fmt.Errorf("empty attachment cache: %w", err)
	}
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return "", fmt.Errorf("create attachment cache: %w", err)
	}
	for _, path := range []string{root, directory} {
		if err := os.Chmod(path, 0o700); err != nil {
			return "", fmt.Errorf("restrict attachment cache: %w", err)
		}
	}
	return directory, nil
}

// avatarDirectory returns the directory that keeps the pictures of avatars a
// source gives only as a download: <connector directory>/avatars/<network>.
// It sits beside the attachment cache, so it has the same protection and
// backup exclusion, but a connector open does not empty it: a kept picture is
// the only copy, since the source's address for it expires.
func avatarDirectory(protectedPath, network string) (string, error) {
	root := filepath.Join(filepath.Dir(protectedPath), "avatars")
	directory := filepath.Join(root, network)
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return "", fmt.Errorf("create avatar directory: %w", err)
	}
	for _, path := range []string{root, directory} {
		if err := os.Chmod(path, 0o700); err != nil {
			return "", fmt.Errorf("restrict avatar directory: %w", err)
		}
	}
	return directory, nil
}

// streamedMime is the attachment media type the job stream contract admits.
var streamedMime = regexp.MustCompile(`^[a-z]{1,32}/[a-z0-9][a-z0-9.+-]{0,95}$`)

var errMediaTooLarge = errors.New("attachment exceeds the stream bound")

// boundedBuffer keeps at most limit bytes and fails past them.
type boundedBuffer struct {
	bytes.Buffer
	limit int
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	if b.Len()+len(p) > b.limit {
		return 0, errMediaTooLarge
	}
	return b.Buffer.Write(p)
}

func mediaType(declared string, data []byte) string {
	parsed, _, err := mime.ParseMediaType(declared)
	if err != nil || !streamedMime.MatchString(parsed) {
		parsed, _, _ = mime.ParseMediaType(http.DetectContentType(data))
	}
	parsed = strings.ToLower(parsed)
	if !streamedMime.MatchString(parsed) {
		return ""
	}
	return parsed
}

// readMediaAnswer reads a direct media answer of the source connector; a
// file answer is written in the attachment cache directory.
func readMediaAnswer(ctx context.Context, response mediaproxy.GetMediaResponse, cache string, maxBytes int) ([]byte, string, error) {
	buffer := &boundedBuffer{limit: maxBytes}
	switch typed := response.(type) {
	case *mediaproxy.GetMediaResponseData:
		defer typed.Reader.Close()
		if typed.ContentLength > int64(maxBytes) {
			return nil, "", errMediaTooLarge
		}
		_, err := io.Copy(buffer, typed.Reader)
		return buffer.Bytes(), typed.ContentType, err
	case *mediaproxy.GetMediaResponseCallback:
		if typed.ContentLength > int64(maxBytes) {
			return nil, "", errMediaTooLarge
		}
		_, err := typed.Callback(buffer)
		return buffer.Bytes(), typed.ContentType, err
	case *mediaproxy.GetMediaResponseFile:
		return readMediaFile(ctx, typed, cache, buffer)
	}
	return nil, "", errors.New("unsupported source media answer")
}

// readMediaFile lets the connector write a temporary file in the attachment
// cache, reads it, and removes it at once.
func readMediaFile(_ context.Context, response *mediaproxy.GetMediaResponseFile, cache string, buffer *boundedBuffer) ([]byte, string, error) {
	file, err := os.CreateTemp(cache, "attachment-*")
	if err != nil {
		return nil, "", err
	}
	defer func() {
		_ = file.Close()
		_ = os.Remove(file.Name())
	}()
	meta, err := response.Callback(file)
	if err != nil {
		return nil, "", err
	}
	source := file
	if meta != nil && meta.ReplacementFile != "" {
		replacement, err := os.Open(meta.ReplacementFile)
		if err != nil {
			return nil, "", err
		}
		defer func() {
			_ = replacement.Close()
			_ = os.Remove(meta.ReplacementFile)
		}()
		source = replacement
	} else if _, err := file.Seek(0, io.SeekStart); err != nil {
		return nil, "", err
	}
	if _, err := io.Copy(buffer, source); err != nil {
		return nil, "", err
	}
	contentType := ""
	if meta != nil {
		contentType = meta.ContentType
	}
	return buffer.Bytes(), contentType, nil
}

// syncMedia fetches one message's attachment from the source, or nil when
// the source cannot supply it or it is too large to keep.
func (runtime *Runtime) syncMedia(ctx context.Context, _ localmatrix.ChatScope, handle string, maxBytes int) (*devicesync.Media, error) {
	direct, ok := runtime.bridge.Network.(bridgev2.DirectMediableNetwork)
	if !ok {
		return nil, nil
	}
	matrix, ok := runtime.bridge.Matrix.(*localmatrix.Connector)
	if !ok {
		return nil, nil
	}
	// Messages store their media as the local content URI the bridge minted.
	uri := handle
	if !strings.HasPrefix(uri, "mxc://") {
		uri = "mxc://" + localmatrix.ServerName + "/" + handle
	}
	mediaID, err := matrix.ParseContentURI(ctx, id.ContentURIString(uri))
	if err != nil {
		return nil, nil
	}
	response, err := direct.Download(ctx, networkid.MediaID(mediaID), nil)
	if err != nil {
		return nil, err
	}
	data, declared, err := readMediaAnswer(ctx, response, runtime.attachments, maxBytes)
	if errors.Is(err, errMediaTooLarge) || len(data) == 0 {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	kind := mediaType(declared, data)
	if kind == "" {
		return nil, nil
	}
	return &devicesync.Media{Mime: kind, Bytes: data}, nil
}
