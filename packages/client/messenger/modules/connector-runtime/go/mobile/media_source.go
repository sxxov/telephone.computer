package mobile

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"go.mau.fi/whatsmeow"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/id"
	"maunium.net/go/mautrix/mediaproxy"

	"telephone.computer/connector-runtime/localmatrix"
)

// Media downloads for readMedia (media.go): through the source's own direct
// media download, or from the picture kept for an avatar a source gives only
// as a download (localmatrix.OpenAvatar), into one file of the attachment
// cache.

var errMediaUnsupported = errors.New("no source download for this media handle")

// interactiveDownload is mautrix's direct media parameter that, when "true",
// lets WhatsApp ask the phone to upload media its servers no longer hold and
// wait for it. A read on screen does not wait on the phone: such media read
// as gone.
const interactiveDownload = "com.beeper.interactive_download_request"

// fetchMedia downloads one handle's media from the source.
func (runtime *Runtime) fetchMedia(ctx context.Context, handle, dir string, maxBytes int64) (mediaFile, error) {
	matrix, ok := runtime.bridge.Matrix.(*localmatrix.Connector)
	if !ok {
		return mediaFile{}, errMediaUnsupported
	}
	mediaID, err := matrix.ParseContentURI(ctx, id.ContentURIString(handle))
	if err != nil {
		return mediaFile{}, errors.Join(errMediaUnsupported, err)
	}
	// An avatar the source gave only as a download was kept when it changed.
	if kept, size, isAvatar, err := matrix.OpenAvatar(mediaID); isAvatar {
		if err != nil {
			return mediaFile{}, err
		}
		defer kept.Close()
		return writeMediaFile(&mediaproxy.GetMediaResponseData{Reader: kept, ContentLength: size}, dir, handle, maxBytes)
	}
	direct, ok := runtime.bridge.Network.(bridgev2.DirectMediableNetwork)
	if !ok {
		return mediaFile{}, errMediaUnsupported
	}
	response, err := direct.Download(ctx, mediaID, map[string]string{interactiveDownload: "false"})
	if err != nil {
		return mediaFile{}, err
	}
	return writeMediaFile(response, dir, handle, maxBytes)
}

// writeMediaFile writes a direct media answer to one file in dir, named by
// the handle, and reads its media type from the answer or its first bytes.
func writeMediaFile(response mediaproxy.GetMediaResponse, dir, handle string, maxBytes int64) (mediaFile, error) {
	file, err := os.CreateTemp(dir, "media-*")
	if err != nil {
		return mediaFile{}, fmt.Errorf("create media file: %w", err)
	}
	kept := false
	defer func() {
		_ = file.Close()
		if !kept {
			_ = os.Remove(file.Name())
		}
	}()
	declared, err := fillMediaFile(response, file, maxBytes)
	if err != nil {
		return mediaFile{}, err
	}
	head := make([]byte, 512)
	read, err := file.ReadAt(head, 0)
	if err != nil && !errors.Is(err, io.EOF) {
		return mediaFile{}, fmt.Errorf("read media file: %w", err)
	}
	info, err := file.Stat()
	if err != nil {
		return mediaFile{}, fmt.Errorf("measure media file: %w", err)
	}
	if info.Size() > maxBytes {
		return mediaFile{}, errMediaTooLarge
	}
	if info.Size() == 0 {
		return mediaFile{}, errors.New("source media is empty")
	}
	// The request's pattern makes the handle's last part 48 hex digits.
	path := filepath.Join(dir, "media-"+strings.TrimPrefix(handle, "mxc://"+localmatrix.ServerName+"/"))
	if err := os.Rename(file.Name(), path); err != nil {
		return mediaFile{}, fmt.Errorf("keep media file: %w", err)
	}
	kept = true
	return mediaFile{path: path, mime: mediaType(declared, head[:read]), size: info.Size()}, nil
}

// fillMediaFile writes the answer's bytes to file, past maxBytes only when
// the source writes the file itself (the size is checked after).
func fillMediaFile(response mediaproxy.GetMediaResponse, file *os.File, maxBytes int64) (string, error) {
	switch typed := response.(type) {
	case mediaproxy.GetMediaResponseWriter:
		if typed.GetContentLength() > maxBytes {
			return "", errMediaTooLarge
		}
		_, err := typed.WriteTo(&boundedFile{file: file, left: maxBytes})
		return typed.GetContentType(), err
	case *mediaproxy.GetMediaResponseFile:
		meta, err := typed.Callback(file)
		if err != nil || meta == nil {
			return "", err
		}
		if meta.ReplacementFile != "" {
			return meta.ContentType, replaceMediaFile(file, meta.ReplacementFile, maxBytes)
		}
		return meta.ContentType, nil
	}
	return "", errMediaUnsupported
}

// replaceMediaFile copies the file a source wrote instead into file.
func replaceMediaFile(file *os.File, replacement string, maxBytes int64) error {
	source, err := os.Open(replacement)
	if err != nil {
		return err
	}
	defer func() {
		_ = source.Close()
		_ = os.Remove(replacement)
	}()
	if err := file.Truncate(0); err != nil {
		return err
	}
	_, err = io.Copy(&boundedFile{file: file, left: maxBytes}, source)
	return err
}

// boundedFile writes from the start of file and fails past its bound.
type boundedFile struct {
	file   *os.File
	offset int64
	left   int64
}

func (bounded *boundedFile) Write(p []byte) (int, error) {
	if int64(len(p)) > bounded.left {
		return 0, errMediaTooLarge
	}
	written, err := bounded.file.WriteAt(p, bounded.offset)
	bounded.offset += int64(written)
	bounded.left -= int64(written)
	return written, err
}

// mediaCode is why a download gave no file, as readMedia answers it; empty
// when it gave one.
func mediaCode(err error) string {
	var refused mautrix.RespError
	switch {
	case err == nil:
		return ""
	case errors.Is(err, errMediaTooLarge):
		return "too_large"
	case errors.Is(err, errMediaUnsupported):
		return "unsupported"
	case errors.Is(err, bridgev2.ErrNotLoggedIn):
		return "source_offline"
	case errors.Is(err, context.DeadlineExceeded):
		return "timed_out"
	case errors.Is(err, os.ErrNotExist),
		errors.As(err, &refused) && refused.StatusCode == http.StatusNotFound,
		errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith403),
		errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith404),
		errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith410):
		return "gone"
	}
	return "failed"
}
