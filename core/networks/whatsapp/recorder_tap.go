//go:build recorder

package whatsapp

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/replay"
)

// The recorder's tap (RFC §9.2, step 1), which only the recorder build compiles: what whatsmeow dispatches to a
// connector's clients, below mautrix-whatsapp, the history chunk each history notification names, and what the
// connector made of each Matrix event, written scrubbed as a recording the player feeds back to the connector.
//
// Where it taps. mautrix-whatsapp adds its handler to each whatsmeow client first, and that handler hands every event
// to the connector's MC hook (connector.NewMC, OnWhatsAppEvent) before anything else. After that it changes some
// events in place (it decrypts reactions and poll votes into the event, and swaps a receipt's sender for its LID), and
// a handler that fails stops whatsmeow's dispatch. A handler of ours, which could only be added after the connector's,
// would record changed events, or none. The hook sees each event exactly as whatsmeow dispatched it, and its
// OnMatrixEvent reports the connector's result for each Matrix event it handled.
//
// Only this file sets the hook (the tap analyzer). The hook is handed the client's MSend and MSave, which would send
// stats to WhatsApp and write into the account; the tap calls neither (the upstream analyzer). Its one call to WhatsApp
// is whatsmeow's public Download, of a history chunk.

// keySize is the size of a recording's key for the scrubber's keyed hash.
const keySize = 32

// historyFetchLimit bounds the tap's fetch of a history chunk, which holds up the client's dispatch while it runs.
const historyFetchLimit = 30 * time.Second

// mcHook and mcClient are the hook and the client the connector hands it, spelled out as the connector declares them,
// unexported, as mClient and mWAClient (mautrix-whatsapp's pkg/connector/mclient.go).
type (
	mcHook = interface {
		OnMatrixEvent(any, time.Duration, error)
		OnWhatsAppEvent(any)
	}
	mcClient = interface {
		MSend(data []byte)
		MSave(data json.RawMessage)
	}
)

// taps are the recordings under way, by the connector whose clients they record.
var taps = struct {
	sync.Mutex
	byConnector map[*wa.WhatsAppConnector]*RecorderTap
}{byConnector: map[*wa.WhatsAppConnector]*RecorderTap{}}

func init() {
	wa.NewMC = makeRecorderHook
}

// RecorderTap is one recording of a connector's clients.
type RecorderTap struct {
	connector *wa.WhatsAppConnector
	recorder  *replay.Recorder
	failures  atomic.Int64
}

// StartRecorderTap starts recording connector's clients into out: each event whatsmeow dispatches to them and the
// connector's result for each Matrix event, scrubbed under the recording's own key, which is random and never written,
// so no mapping can be reversed or linked to another recording. The connector calls the hook as a client connects, so a
// client is recorded from its next connection: record before the accounts connect. A connector records once at a time.
func StartRecorderTap(connector *wa.WhatsAppConnector, out io.Writer) (*RecorderTap, error) {
	key := make([]byte, keySize)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	taps.Lock()
	defer taps.Unlock()
	if taps.byConnector[connector] != nil {
		return nil, errors.New("whatsapp: the connector is recording already")
	}
	tap := &RecorderTap{connector: connector, recorder: replay.NewRecorder(out, key, time.Now())}
	taps.byConnector[connector] = tap
	return tap, nil
}

// Close ends the recording, so a client that connects later is not tapped, and returns the recorder's report, which
// the caller writes beside the recording (layout.ReportPath): what the scrub did, by field, and the observations the
// tap lost (replay.ReportFailuresKey), never a value. Close once the connector's clients have disconnected: one still
// connected would go on writing to out.
func (tap *RecorderTap) Close() map[string]int {
	taps.Lock()
	delete(taps.byConnector, tap.connector)
	taps.Unlock()
	report := tap.recorder.Report()
	report[replay.ReportFailuresKey] = int(tap.failures.Load())
	return report
}

// record writes one line. A failed write is counted in the report, as its content may not be logged.
func (tap *RecorderTap) record(kind string, value any) {
	if tap.recorder.Record(kind, value) != nil {
		tap.failures.Add(1)
	}
}

// observe runs one observation into the tap. A call that panics (a scrubber bug on a value nobody foresaw) is not
// recovered (proposal 0002): the panic goes on into whatsmeow's dispatch, which logs it and drops the event, or into
// the connector's Matrix handler. On its way it leaves a withheld line where the observation should be (value names
// its type only) and a count in the report, so the review lists the hole and Approve refuses the recording: a
// recording with a hole is never committed. Should the withheld line be lost too, the next line's number shows the
// gap, which Approve refuses as well.
func (tap *RecorderTap) observe(kind string, value any, call func()) {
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

// makeRecorderHook returns connector.NewMC, which the connector calls as each client connects, with that client, its
// own *WhatsAppClient: a client of a connector that records gets a capture of that recording, and any other client a
// hook that does nothing. Neither ever calls the client's MSend or MSave. The connector calls it on each Connect, and
// only with a whatsmeow client (Connect returns before without one), so the capture keeps the client that connects: the
// connector may clear its field later, when the account is unlinked, while the client's dispatch still runs.
func makeRecorderHook(_ json.RawMessage, client mcClient) mcHook {
	waClient := client.(*wa.WhatsAppClient)
	taps.Lock()
	tap := taps.byConnector[waClient.Main]
	taps.Unlock()
	if tap == nil {
		return idle{}
	}
	return capture{tap: tap, client: waClient.Client}
}

// idle is the hook of a client no recording holds.
type idle struct{}

func (idle) OnMatrixEvent(any, time.Duration, error) {}
func (idle) OnWhatsAppEvent(any)                     {}

// capture is the hook of a recording connector's client, with that client's whatsmeow client, which fetches the
// history chunks its notifications name.
type capture struct {
	tap    *RecorderTap
	client *whatsmeow.Client
}

// OnWhatsAppEvent records an event as whatsmeow dispatched it, and after a history notification from the account itself
// the chunk it names. Which history to take copies a rule upstream does not export: whatsmeow takes history only from
// the account itself (message.go, handleProtocolMessage), and so does the connector (pkg/connector/handlewhatsapp.go,
// handleWAMessage), which also needs the bridge's backfill on. So the chunk of anyone else's notification is not
// fetched. A chunk inline in the notification is recorded with it.
func (c capture) OnWhatsAppEvent(event any) {
	c.tap.observe(replay.KindEvent, event, func() {
		c.tap.record(replay.KindEvent, event)
	})
	message, ok := event.(*events.Message)
	if !ok {
		return
	}
	if notice := message.Message.GetProtocolMessage().GetHistorySyncNotification(); message.Info.IsFromMe &&
		notice != nil && notice.InitialHistBootstrapInlinePayload == nil {
		c.tap.observe(replay.KindHistoryChunk, (*events.HistorySync)(nil), func() {
			c.recordHistoryChunk(notice)
		})
	}
}

// recordHistoryChunk fetches the chunk a history notification names with whatsmeow's Download and records it decoded as
// whatsmeow's DownloadHistorySync decodes it, without what that stores (push names, LID mappings); or it records why it
// could not, by the error's kind. It runs in the dispatch, before the connector saves the notification for its own
// download, so the chunk is still on WhatsApp's media host: a recorder build downloads each chunk twice. The fetch runs
// under the client's BackgroundEventCtx, which the connector sets to the bridge's background context, so a stopping
// bridge cancels it at once rather than waiting on the dispatch.
func (c capture) recordHistoryChunk(notice *waE2E.HistorySyncNotification) {
	ctx, cancel := context.WithTimeout(c.client.BackgroundEventCtx, historyFetchLimit)
	defer cancel()
	blob, err := c.client.Download(ctx, notice)
	if err == nil {
		var history *events.HistorySync
		if history, err = decodeHistoryChunk(blob, notice); err == nil {
			c.tap.record(replay.KindHistoryChunk, history)
			return
		}
	}
	c.tap.record(replay.KindHistoryChunk, &replay.Failure{Of: replay.KindHistoryChunk, Error: replay.ClassifyError(err)})
}

// decodeHistoryChunk returns a fetched chunk as whatsmeow would dispatch it, with the notification that named it.
func decodeHistoryChunk(blob []byte, notice *waE2E.HistorySyncNotification) (*events.HistorySync, error) {
	history, err := replay.DecodeHistory(blob)
	if err != nil {
		return nil, err
	}
	return &events.HistorySync{Data: history, Notification: notice}, nil
}

// OnMatrixEvent records the connector's result for a Matrix event: its type and the error's kind. The event's content
// is ours, not WhatsApp's.
func (c capture) OnMatrixEvent(event any, _ time.Duration, err error) {
	c.tap.observe(replay.KindMatrixResult, (*replay.MatrixResult)(nil), func() {
		c.tap.record(replay.KindMatrixResult, &replay.MatrixResult{Event: formatMatrixEventName(event),
			Error: replay.ClassifyError(err)})
	})
}

// formatMatrixEventName names a Matrix event's type in lower case, without its package ("matrixmessage"). bridgev2
// declares some events as aliases of one generic type (MatrixRoomMeta, MatrixEventBase), whose name they would share,
// so each of those is named by its alias. With its type arguments a name would be no kept token (core/replay's
// tokenForm and maxToken), and the scrub would rewrite it as text. A generic event bridgev2 adds after a bump is named
// by its generic type until it is listed here.
func formatMatrixEventName(event any) string {
	switch event.(type) {
	case *bridgev2.MatrixRoomName:
		return "matrixroomname"
	case *bridgev2.MatrixRoomAvatar:
		return "matrixroomavatar"
	case *bridgev2.MatrixRoomTopic:
		return "matrixroomtopic"
	case *bridgev2.MatrixDisappearingTimer:
		return "matrixdisappearingtimer"
	case *bridgev2.MatrixMarkedUnread:
		return "matrixmarkedunread"
	case *bridgev2.MatrixMute:
		return "matrixmute"
	case *bridgev2.MatrixRoomTag:
		return "matrixroomtag"
	case *bridgev2.MatrixDeleteChat:
		return "matrixdeletechat"
	case *bridgev2.MatrixAcceptMessageRequest:
		return "matrixacceptmessagerequest"
	}
	name := fmt.Sprintf("%T", event)
	if open := strings.IndexByte(name, '['); open >= 0 {
		name = name[:open]
	}
	return strings.ToLower(name[strings.LastIndexByte(name, '.')+1:])
}
