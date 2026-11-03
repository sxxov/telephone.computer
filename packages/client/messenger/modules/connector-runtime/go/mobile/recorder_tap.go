//go:build recorder

package mobile

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/connector-runtime/replay"
)

// The recorder build (build tag recorder; RFC §9.2) taps whatsmeow's events
// below mautrix-whatsapp and writes them, scrubbed, as a recording a replay
// can feed back to the real connector. Release builds compile
// recorder_release.go instead; build-mobile.sh checks every bound binary for
// the replay package.
//
// Where it taps. mautrix-whatsapp adds its handler to each whatsmeow client
// first, and its handler hands every event to the connector's MC hook
// (connector.NewMC, OnWhatsAppEvent) before anything else. After that it
// changes some events in place (it decrypts reactions and poll votes into the
// event, and swaps a receipt's sender for its LID), and a handler that fails
// stops whatsmeow's dispatch. A handler of ours, which can only be added
// after the connector's, would record changed events, or none. The MC hook
// sees each event exactly as whatsmeow dispatched it, and its OnMatrixEvent
// reports the connector's result for each Matrix event.
//
// Arming. A runtime records only when a directory named recorder sits next
// to its protected database; the recording workflow creates it. Each Open
// starts one recording, <start>.jsonl, and Close writes the scrubber's
// report, <start>.report.json, beside it. The keyed hash's key is random for
// each recording and never written, so no mapping can be reversed or linked
// to another recording.

// recorderDirectory is the directory, next to the protected database, that
// arms the recorder.
const recorderDirectory = "recorder"

// historyFetchLimit bounds the tap's own fetch of a history chunk.
const historyFetchLimit = 30 * time.Second

var taps = struct {
	sync.Mutex
	byConnector map[*wa.WhatsAppConnector]*recorderTap
}{byConnector: map[*wa.WhatsAppConnector]*recorderTap{}}

func init() {
	wa.NewMC = newRecorderMC
}

type recorderTap struct {
	source   *nativeWhatsAppConnector
	recorder *replay.Recorder
	file     *os.File
	report   string
	failures atomic.Int64
}

// armRecorder starts a recording for this runtime if the recorder directory
// exists. It runs before the bridge starts, so the first event is recorded,
// and a build armed to record that cannot record fails to open.
func (source *nativeWhatsAppConnector) armRecorder(protectedPath string) error {
	directory := filepath.Join(filepath.Dir(protectedPath), recorderDirectory)
	if info, err := os.Stat(directory); errors.Is(err, os.ErrNotExist) || (err == nil && !info.IsDir()) {
		return nil
	} else if err != nil {
		return err
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return err
	}
	name := filepath.Join(directory, time.Now().UTC().Format("20060102T150405.000000000Z"))
	file, err := os.OpenFile(name+".jsonl", os.O_CREATE|os.O_EXCL|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	tap := &recorderTap{source: source, recorder: replay.NewRecorder(file, key, time.Now), file: file, report: replay.ReportPath(name + ".jsonl")}
	taps.Lock()
	taps.byConnector[source.WhatsAppConnector] = tap
	taps.Unlock()
	return nil
}

// closeRecorder ends this runtime's recording, after the bridge stopped.
func (source *nativeWhatsAppConnector) closeRecorder() error {
	taps.Lock()
	tap := taps.byConnector[source.WhatsAppConnector]
	delete(taps.byConnector, source.WhatsAppConnector)
	taps.Unlock()
	if tap == nil {
		return nil
	}
	report := tap.recorder.Report()
	report[replay.FailuresKey] = int(tap.failures.Load())
	encoded, err := json.MarshalIndent(report, "", "  ")
	if err == nil {
		err = os.WriteFile(tap.report, append(encoded, '\n'), 0o600)
	}
	return errors.Join(err, tap.file.Close())
}

// recordSend records what whatsmeow returned for one of the runtime's sends.
func (source *nativeWhatsAppConnector) recordSend(to types.JID, message *waE2E.Message, response whatsmeow.SendResponse, err error) {
	if tap := tapOf(source.WhatsAppConnector); tap != nil {
		tap.recordSend(to, message, response, err)
	}
}

func (tap *recorderTap) recordSend(to types.JID, message *waE2E.Message, response whatsmeow.SendResponse, err error) {
	tap.observe(replay.KindSendResult, (*replay.SendResult)(nil), func() {
		tap.record(replay.KindSendResult, &replay.SendResult{To: to, Message: message, Response: response, Error: replay.ErrorKind(err)})
	})
}

func tapOf(connector *wa.WhatsAppConnector) *recorderTap {
	taps.Lock()
	defer taps.Unlock()
	return taps.byConnector[connector]
}

// record writes one line; a failed write is counted in the report, as its
// content may not be logged.
func (tap *recorderTap) record(kind string, value any) {
	if tap.recorder.Record(kind, value) != nil {
		tap.failures.Add(1)
	}
}

// observe runs one entry into the tap. A call that panics (a scrubber bug on
// a value nobody foresaw) is not recovered (proposal 0002): the panic goes on
// into whatsmeow's dispatch, which logs it and drops the event, or into the
// send that called the tap. On its way it leaves a withheld line where the
// observation should be (value names its type only), and a count in the
// report, so the review lists the hole and Approve refuses the recording: a
// recording with a hole is never committed. Should the withheld line be lost
// too, the next line's number shows the gap, which Approve refuses as well.
func (tap *recorderTap) observe(kind string, value any, call func()) {
	returned := false
	defer func() {
		if !returned {
			tap.failures.Add(1)
			if tap.recorder.Withhold(kind, value, "panicked") != nil {
				tap.failures.Add(1)
			}
		}
	}()
	call()
	returned = true
}

// newRecorderMC is connector.NewMC: a client of an armed runtime gets a tap,
// any other client a hook that does nothing. Neither ever calls the client's
// MSend or MSave.
func newRecorderMC(_ json.RawMessage, client interface {
	MSend(data []byte)
	MSave(data json.RawMessage)
}) interface {
	OnMatrixEvent(any, time.Duration, error)
	OnWhatsAppEvent(any)
} {
	if waClient, ok := client.(*wa.WhatsAppClient); ok {
		if tap := tapOf(waClient.Main); tap != nil {
			return clientTap{tap: tap, client: waClient}
		}
	}
	return idleTap{}
}

type idleTap struct{}

func (idleTap) OnMatrixEvent(any, time.Duration, error) {}
func (idleTap) OnWhatsAppEvent(any)                     {}

type clientTap struct {
	tap    *recorderTap
	client *wa.WhatsAppClient
}

// OnWhatsAppEvent records an event as whatsmeow dispatched it. The runtime's
// own copy of a send (send_echo.go) is not WhatsApp's, so it is skipped; the
// send's result is recorded where it returns.
func (c clientTap) OnWhatsAppEvent(raw any) {
	c.tap.observe(replay.KindEvent, raw, func() {
		if _, own := c.tap.source.ownEchoes.Load(raw); own {
			return
		}
		c.tap.record(replay.KindEvent, raw)
		if message, ok := raw.(*events.Message); ok {
			c.recordHistoryChunk(message.Message.GetProtocolMessage().GetHistorySyncNotification())
		}
	})
}

// OnMatrixEvent records the connector's result for a Matrix event: its type
// and the error's kind. The event's content is ours, not WhatsApp's.
func (c clientTap) OnMatrixEvent(evt any, _ time.Duration, err error) {
	c.tap.observe(replay.KindMatrixResult, (*replay.MatrixResult)(nil), func() {
		c.tap.record(replay.KindMatrixResult, &replay.MatrixResult{Event: matrixEventName(evt), Error: replay.ErrorKind(err)})
	})
}

// recordHistoryChunk fetches the blob a history notification names and
// records it decoded, as whatsmeow's DownloadHistorySync would, but without
// its side effects (it stores push names and LID mappings). It runs in the
// dispatch, before the connector queues the notification, so the blob is
// still on WhatsApp's media host: the connector deletes it only after its
// own download. This is one extra download per chunk, in recorder builds
// only. An inline blob needs no fetch: it is recorded inside the event.
func (c clientTap) recordHistoryChunk(notice *waE2E.HistorySyncNotification) {
	if notice == nil || notice.InitialHistBootstrapInlinePayload != nil || c.client.Client == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), historyFetchLimit)
	defer cancel()
	blob, err := c.client.Client.Download(ctx, notice)
	if err == nil {
		var history *events.HistorySync
		if history, err = decodedChunk(blob, notice); err == nil {
			c.tap.record(replay.KindHistoryChunk, history)
			return
		}
	}
	c.tap.record(replay.KindHistoryChunk, &replay.Failure{Of: "history_chunk", Error: replay.ErrorKind(err)})
}

func decodedChunk(blob []byte, notice *waE2E.HistorySyncNotification) (*events.HistorySync, error) {
	history, err := replay.DecodeHistory(blob)
	if err != nil {
		return nil, err
	}
	return &events.HistorySync{Data: history, Notification: notice}, nil
}

// matrixEventName names a Matrix event's type in lower case, without its
// package or type parameters ("matrixreaction").
func matrixEventName(evt any) string {
	name := fmt.Sprintf("%T", evt)
	if open := strings.IndexByte(name, '['); open >= 0 {
		name = name[:open]
	}
	return strings.ToLower(name[strings.LastIndexByte(name, '.')+1:])
}
