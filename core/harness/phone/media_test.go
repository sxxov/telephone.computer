package phone

import (
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/replay"
	"telephone.computer/shared/harness/sink"
)

// The fake serves pairing-history, line by line, to a linked bare whatsmeow client that takes its history itself, as
// the connector's client does (ManualHistorySyncDownload): the account's phone sends its protocol messages to its own
// devices as peer stanzas, and each history notification that names a blob names one the fake keeps on its media host,
// made from the chunk the recorder's tap fetched for it. At the chunk's line the test fetches the chunk as the tap
// did, with whatsmeow's own Download. The phone shares its own app state sync key in place of the line's, and each
// collection's full sync completes at the version of the phone's empty collection. Each dispatched event equals its
// line, but for what Compare leaves out and the keys the fake makes in place of the recorded ones: the blob's fields
// (KeepHistory), and the shared sync key's id and bytes (AppStateKey). Each chunk equals its line.
func TestTheFakeServesPairingHistoryThroughWhatsmeow(t *testing.T) {
	t.Parallel()
	entries := readRecordedCase(t, "pairing-history")
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the fake reported %q", reported)
			}
		}()
		server := New(checked)
		account := findFirstMessage(t, entries).Info.Sender
		client := server.LinkDeviceWithLID(user, types.JID{User: account.User, Device: 1, Server: account.Server})
		client.ManualHistorySyncDownload = true
		served := &pairingHistory{t: t, server: server, client: client, seen: WatchDispatched(client), entries: entries,
			notices: map[int]*waE2E.HistorySyncNotification{}}
		for _, entry := range entries {
			served.serve(entry)
		}
		for _, extra := range served.seen.TakeRest() {
			t.Errorf("the client dispatched a %T no line records", extra)
		}
	})
}

// pairingHistory serves a case's lines to one client and takes the event each one makes it dispatch.
type pairingHistory struct {
	t       *testing.T
	server  *Server
	client  *whatsmeow.Client
	seen    *Dispatched
	entries []replay.RecordingEntry
	notices map[int]*waE2E.HistorySyncNotification // the fake's notification of each chunk line's blob, by its seq
}

// serve has the fake do what makes the client dispatch entry's event, then takes that event; or, for a chunk, fetches
// it as the tap did. A kind it cannot serve fails, named.
func (p *pairingHistory) serve(entry replay.RecordingEntry) {
	p.t.Helper()
	to := p.client.Store.GetJID()
	want := entry.Decoded
	var err error
	switch line := entry.Decoded.(type) {
	case *events.Connected:
		err = p.client.Connect()
	case *events.OfflineSyncCompleted:
		// The greeting before it ends with the offline sync.
	case *events.AppStateSyncComplete:
		// The phone's sync key, once shared, set off a full sync of every collection.
	case *events.Message:
		if line, err = p.addKeys(entry.Seq, line); err == nil {
			want, err = line, p.server.ServePhoneMessage(to, line)
		}
	case *events.HistorySync:
		p.addChunk(entry, line)
		return
	default:
		p.t.Fatalf("line %d: the fake cannot serve a %s %s", entry.Seq, entry.Kind, entry.Type)
	}
	if err != nil {
		p.t.Fatalf("line %d (%s): %v", entry.Seq, entry.Type, err)
	}
	event, err := p.seen.Take(want)
	if err != nil {
		p.t.Fatalf("line %d: %v", entry.Seq, err)
	}
	if err := CompareDispatched(event, want); err != nil {
		p.t.Errorf("line %d: %v", entry.Seq, err)
	}
}

// addKeys is line, the phone's message at seq, as the fake sends it, with the keys the fake makes in place of the
// recorded ones: a share of the app state sync key shares the phone's own id and bytes; a history notification that
// names a blob names the one the fake keeps of the chunk the tap fetched for it, the case's next chunk line with that
// notification.
func (p *pairingHistory) addKeys(seq int, line *events.Message) (*events.Message, error) {
	protocol := line.Message.GetProtocolMessage()
	var change func(*waE2E.ProtocolMessage)
	switch notice := protocol.GetHistorySyncNotification(); {
	case protocol.GetAppStateSyncKeyShare() != nil:
		phones, err := p.server.FindAppStateKey(p.client.Store.GetJID())
		if err != nil {
			return nil, err
		}
		// The key's id and its bytes are the phone's; its fingerprint and time stay the line's.
		change = func(m *waE2E.ProtocolMessage) {
			for _, key := range m.AppStateSyncKeyShare.Keys {
				key.KeyID.KeyID, key.KeyData.KeyData = phones.GetKeyID().GetKeyID(), phones.GetKeyData().GetKeyData()
			}
		}
	case notice.GetDirectPath() != "":
		kept, err := p.keep(seq, notice)
		if err != nil {
			return nil, err
		}
		change = func(m *waE2E.ProtocolMessage) { m.HistorySyncNotification = kept }
	default:
		return line, nil
	}
	served := *line
	served.Message, served.RawMessage = proto.CloneOf(line.Message), proto.CloneOf(line.RawMessage)
	change(served.Message.ProtocolMessage)
	change(served.RawMessage.ProtocolMessage)
	return &served, nil
}

// keep has the fake keep the chunk the tap fetched for notice, the notification at seq, and returns the fake's
// notification of it.
func (p *pairingHistory) keep(seq int, notice *waE2E.HistorySyncNotification) (*waE2E.HistorySyncNotification, error) {
	for _, entry := range p.entries[seq+1:] {
		if chunk, ok := entry.Decoded.(*events.HistorySync); ok && proto.Equal(chunk.Notification, notice) {
			kept, err := p.server.KeepMediaHistory(chunk.Data, notice)
			p.notices[entry.Seq] = kept
			return kept, err
		}
	}
	p.t.Fatalf("line %d: a history notification no chunk line follows", seq)
	return nil, nil
}

// addChunk fetches the chunk line's blob as the tap did, with whatsmeow's Download, and checks it equals the line.
func (p *pairingHistory) addChunk(entry replay.RecordingEntry, line *events.HistorySync) {
	p.t.Helper()
	notice := p.notices[entry.Seq]
	if notice == nil {
		p.t.Fatalf("line %d: a chunk no history notification named", entry.Seq)
	}
	blob, err := p.client.Download(p.t.Context(), notice)
	if err != nil {
		p.t.Fatalf("line %d: fetching the chunk: %v", entry.Seq, err)
	}
	chunk, err := replay.DecodeHistory(blob)
	if err != nil {
		p.t.Fatalf("line %d: opening the chunk: %v", entry.Seq, err)
	}
	if !proto.Equal(chunk, line.Data) {
		p.t.Errorf("line %d: fetched a chunk of %d conversations unlike the line's %d", entry.Seq,
			len(chunk.GetConversations()), len(line.Data.GetConversations()))
	}
}

// readRecordedChunk is the named case's largest history chunk, by its conversations, as the recorder's tap fetched it.
func readRecordedChunk(t *testing.T, name string) *events.HistorySync {
	var largest *events.HistorySync
	for _, entry := range readRecordedCase(t, name) {
		if chunk, ok := entry.Decoded.(*events.HistorySync); ok && (largest == nil ||
			len(chunk.Data.GetConversations()) > len(largest.Data.GetConversations())) {
			largest = chunk
		}
	}
	if largest == nil {
		t.Fatalf("the case %s holds no history chunk", name)
	}
	return largest
}
