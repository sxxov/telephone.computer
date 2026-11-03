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

// bytes scrubs bytes as a secret. The walker scrubs the inline history blob
// as the history it holds instead, and history notes it.
func (s *Scrubber) bytes(value []byte, f field) []byte {
	if len(value) == 0 {
		return value
	}
	s.note(mapSecret, f.path)
	return s.secretBytes(value)
}

func (s *Scrubber) history(path string) {
	s.note(nestedSync, path)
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

func parseDecimal(value string) (int64, bool) {
	n, err := strconv.ParseInt(value, 10, 64)
	return n, err == nil
}

func formatDecimal(n int64) string {
	return strconv.FormatInt(n, 10)
}
