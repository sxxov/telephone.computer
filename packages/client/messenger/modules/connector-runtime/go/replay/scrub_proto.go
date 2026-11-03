package replay

import (
	"bytes"
	"compress/zlib"
	"errors"
	"io"
	"strconv"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"google.golang.org/protobuf/proto"
)

// inlineHistoryPath is the first history sync's blob, carried inside its
// notification: a compressed HistorySync, scrubbed as one rather than
// replaced, so the replay still has the history.
var inlineHistoryPath = fieldPath(&waE2E.HistorySyncNotification{}, "initialHistBootstrapInlinePayload")

// maxInlineHistory bounds the decompressed inline blob. WhatsApp sends a few
// hundred kilobytes; a larger blob is treated as opaque bytes.
const maxInlineHistory = 64 << 20

// bytes scrubs bytes, in a slice or an array: always as a secret, except
// the inline history blob, which is scrubbed as the history it holds.
func (s *Scrubber) bytes(w walker, value []byte, f field, depth int) []byte {
	if len(value) == 0 {
		return value
	}
	if f.path == inlineHistoryPath {
		if out, ok := inlineHistory(w, value, depth); ok {
			s.note(nestedSync, f.path)
			return out
		}
	}
	s.note(mapSecret, f.path)
	return s.secretBytes(value)
}

// DecodeHistory decodes a history sync blob as whatsmeow's
// DownloadHistorySync does (zlib, then a HistorySync), without storing
// anything or dispatching events.
func DecodeHistory(blob []byte) (*waHistorySync.HistorySync, error) {
	reader, err := zlib.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil, err
	}
	raw, err := io.ReadAll(io.LimitReader(reader, maxInlineHistory+1))
	if err != nil {
		return nil, err
	}
	if len(raw) > maxInlineHistory {
		return nil, errors.New("replay: history blob over the size bound")
	}
	var history waHistorySync.HistorySync
	if err := (proto.UnmarshalOptions{AllowPartial: true}).Unmarshal(raw, &history); err != nil {
		return nil, err
	}
	return &history, nil
}

// EncodeHistory is DecodeHistory's inverse: the history, marshalled
// deterministically and compressed with zlib, as WhatsApp sends a history
// sync blob.
func EncodeHistory(history *waHistorySync.HistorySync) ([]byte, error) {
	raw, err := proto.MarshalOptions{Deterministic: true, AllowPartial: true}.Marshal(history)
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	writer := zlib.NewWriter(&out)
	if _, err := writer.Write(raw); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// inlineHistory walks an inline history blob as the history it holds and
// encodes it again.
func inlineHistory(w walker, blob []byte, depth int) ([]byte, bool) {
	history, err := DecodeHistory(blob)
	if err != nil {
		return nil, false
	}
	w.message(history.ProtoReflect(), depth+1)
	scrubbed, err := EncodeHistory(history)
	return scrubbed, err == nil
}

func parseDecimal(value string) (int64, bool) {
	n, err := strconv.ParseInt(value, 10, 64)
	return n, err == nil
}

func formatDecimal(n int64) string {
	return strconv.FormatInt(n, 10)
}
