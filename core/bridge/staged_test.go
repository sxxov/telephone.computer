package bridge

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
)

// The sweep as a core starts again after its process died deletes each file no send names, such as one staged for a
// send the process died before writing. A send whose dispatch had begun when the process died is unknown, and keeps
// its file and its row's URL for the user's Retry; a send waiting for its login to connect keeps them too, and goes
// with them once it does.
func TestTheSweepAfterADeathKeepsTheFilesOfTheSendsThatMayStillGo(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	media := filepath.Join(dir, "sending")
	if err := os.Mkdir(media, 0o700); err != nil {
		t.Fatal(err)
	}
	open := func() (*store.Store, *bridged) {
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		n := &world{media: media, features: makePhotoFeatures()}
		n.send = func(*bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: deriveEventTime(9)}}, nil
		}
		b, err := start(t.Context(), s, upstream, n)
		if err != nil {
			t.Fatal(err)
		}
		return s, b
	}
	s, b := open()
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	rows, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	b.matrix.HoldOutbox(b.login.ID)
	sends := map[string]int64{}
	for i, name := range []string{"waits.jpg", "interrupted.jpg", "stray.jpg"} {
		if err := os.WriteFile(filepath.Join(media, name), []byte(sink.Sentinel), 0o600); err != nil {
			t.Fatal(err)
		}
		if name == "stray.jpg" {
			continue // staged, and the process died before its send was written
		}
		if sends[name], err = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9 + i),
			File: &OutboxFile{Kind: event.MsgImage, Staged: name, Name: name, Mime: "image/jpeg"}}); err != nil {
			t.Fatal(err)
		}
	}
	// The process dies as the second send's dispatch begins.
	pending, waiting := store.ReadOutboxStatuses()
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		return q.BeginSendHandOver(t.Context(), coredb.BeginSendHandOverParams{Pending: pending,
			Rowid: sends["interrupted.jpg"], Waiting: waiting})
	}); err != nil {
		t.Fatal(err)
	}
	waits := readSendStagedName(t, s, sends["waits.jpg"])
	interrupted := readSendStagedName(t, s, sends["interrupted.jpg"])
	b.bridge.Stop()
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	s, b = open()
	t.Cleanup(func() {
		b.bridge.Stop()
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	b.matrix.SweepStaged(t.Context())
	kept := slices.Sorted(slices.Values([]string{waits, interrupted}))
	if left := listStagedFiles(t, media); !slices.Equal(left, kept) {
		t.Errorf("the media directory holds %q; want the waiting and the interrupted sends' files", left)
	}
	for name, want := range map[string]string{"waits.jpg": string(formatFileURI(waits)),
		"interrupted.jpg": string(formatFileURI(interrupted))} {
		if url := readSendURL(t, s, sends[name]); url != want {
			t.Errorf("the %s send's row names %q; want %q", name, url, want)
		}
	}
}

func listStagedFiles(t *testing.T, media string) []string {
	entries, err := os.ReadDir(media)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	return names
}

// readSendStagedName returns the name in the media directory of the file the send of rowid took, as its row names it.
func readSendStagedName(t *testing.T, s *store.Store, rowid int64) string {
	var name string
	if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
		name, err = readStagedName(t.Context(), q, rowid)
		return err
	}); err != nil || name == "" {
		t.Fatalf("the send of row %d names %q, %v; want its file", rowid, name, err)
	}
	return name
}

func readSendURL(t *testing.T, s *store.Store, rowid int64) string {
	var media string
	if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
		media, err = q.SendMedia(t.Context(), rowid)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	var content event.MessageEventContent
	if err := json.Unmarshal([]byte(media), &content); err != nil {
		t.Fatal(err)
	}
	return string(content.URL)
}

// A file the user picks is staged in the outbox's media directory under a name the core makes, a fresh one each time,
// so the same file staged for two sends is two files; its bytes come from a stream, never a path. A file larger than
// the outbox stages is refused, and leaves nothing in the directory.
func TestAFileIsStagedUnderANameOfItsOwn(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	c := New(nil, media, nil)
	var names []string
	for range 2 {
		name, fits, err := c.WriteStaged(strings.NewReader(sink.Sentinel))
		if err != nil || !fits {
			t.Fatal(err)
		}
		names = append(names, name)
	}
	if names[0] == names[1] || filepath.Base(names[0]) != names[0] {
		t.Errorf("the file was staged as %q; want two names of their own, no path", names)
	}
	for _, name := range names {
		if data, err := os.ReadFile(filepath.Join(media, name)); err != nil || string(data) != sink.Sentinel {
			t.Errorf("%s holds %d bytes, %v; want the file's %d", name, len(data), err, len(sink.Sentinel))
		}
	}
	c.stagedLimit = int64(len(sink.Sentinel)) - 1
	if name, fits, err := c.WriteStaged(strings.NewReader(sink.Sentinel)); fits || err != nil {
		t.Errorf("a file over the limit was staged as %q, fitting %t, %v; want it refused", name, fits, err)
	}
	if left := listStagedFiles(t, media); !slices.Equal(left, slices.Sorted(slices.Values(names))) {
		t.Errorf("the media directory holds %q; want the two staged files alone", left)
	}
}

// A staged file goes with one send: a second send naming a file a send in the outbox holds is refused, so the first
// send's file stays until that send leaves the outbox, and no send uploads a file staged for another.
func TestAStagedFileGoesWithOneSend(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	photos := makePhotoFeatures()
	n := &world{features: photos, media: media}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	rows, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	name, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
	if err != nil || !fits {
		t.Fatal(err)
	}
	// The first send waits for its login to connect, holding the file.
	n.offline.Store(true)
	photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
	first, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9), File: photo})
	if err != nil {
		t.Fatal(err)
	}
	_, err = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(10), File: photo})
	if !errors.Is(err, errStagedTwice) {
		t.Errorf("the second send of the file answered %v; want it refused", err)
	}
	// A send naming the file the first send took it as is refused too.
	taken := &OutboxFile{Kind: event.MsgImage, Staged: readSendStagedName(t, b.store, first), Name: "photo.jpg",
		Mime: "image/jpeg"}
	_, err = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(11), File: taken})
	if !errors.Is(err, errStagedTwice) {
		t.Errorf("a send of the file the first send took answered %v; want it refused", err)
	}
	data, err := os.ReadFile(filepath.Join(media, readSendStagedName(t, b.store, first)))
	if err != nil || !bytes.Equal(data, []byte(sink.Sentinel)) {
		t.Errorf("the first send's file holds %d bytes, %v; want its %d", len(data), err, len(sink.Sentinel))
	}
	if rows, err = b.readChatRows(t.Context(), dm); err != nil || len(rows.parts) != 2 {
		t.Errorf("the chat holds %+v, %v; want the message and the first send alone", rows.parts, err)
	}
}

// A file send refused after it took its staged file, its write failing as one to a chat erased as the user taps send
// fails, deletes the file it took: no row names it, so nothing else would until the next start.
func TestAFileSendWhoseWriteFailsDeletesTheFileItTook(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{media: media})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	name, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
	if err != nil || !fits {
		t.Fatal(err)
	}
	const erased = 1 << 20
	photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
	if _, err := b.matrix.SendViaOutbox(t.Context(), erased, OutboxText{At: deriveEventTime(9), File: photo}); err == nil {
		t.Error("the send to a chat with no row was taken")
	}
	if left := listStagedFiles(t, media); len(left) != 0 {
		t.Errorf("the media directory holds %d files after the refused send; want none", len(left))
	}
}

// A send naming the staged file of a send that has just left the outbox, its release committed and its file not yet
// deleted, is refused with no row: the delete that follows takes no file a send in the outbox names.
func TestASendNamingTheFileOfASendLeavingTheOutboxIsRefused(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	photos := makePhotoFeatures()
	n := &world{features: photos, media: media}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	rows, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	name, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
	if err != nil || !fits {
		t.Fatal(err)
	}
	n.offline.Store(true)
	photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
	first, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9), File: photo})
	if err != nil {
		t.Fatal(err)
	}
	// The first send leaves the outbox as commitThenDeleteStaged lets one go, held between its commit and its delete.
	var released string
	if err := b.matrix.write(t.Context(), "release", func(q *coredb.Queries) (err error) {
		released, err = releaseFromOutbox(t.Context(), q, first)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	_, err = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(10), File: photo})
	if !errors.Is(err, errStagedTwice) {
		t.Errorf("the second send of the file answered %v; want it refused", err)
	}
	b.matrix.deleteStaged(t.Context(), released)
	if rows, err = b.readChatRows(t.Context(), dm); err != nil || len(rows.parts) != 2 {
		t.Errorf("the chat holds %d rows, %v; want the message and the first send alone", len(rows.parts), err)
	}
	if left := listStagedFiles(t, media); len(left) != 0 {
		t.Errorf("the media directory holds %d files once the first send's is deleted; want none", len(left))
	}
}

// Two sends racing to name one staged file: one takes it and the other is refused with no row, though the network
// takes the first at once, so its file may go while the second is on its way. The file stays until the network has
// read it, and goes once its send leaves the outbox.
func TestAStagedFileIsTakenByOneOfTwoRacingSends(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		media := t.TempDir()
		photos := makePhotoFeatures()
		var b *bridged
		var read [][]byte
		n := &world{features: photos, media: media, send: func(msg *bridgev2.MatrixMessage) (
			*bridgev2.MatrixMessageResponse, error,
		) {
			data, err := b.bridge.Bot.DownloadMedia(t.Context(), msg.Content.URL, msg.Content.File)
			if err != nil {
				return nil, err
			}
			read = append(read, data)
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: deriveEventTime(9)}}, nil
		}}
		var err error
		if b, err = start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		rows, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		name, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
		if err != nil || !fits {
			t.Fatal(err)
		}
		photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
		answers := make([]error, 2)
		var racers sync.WaitGroup
		for i := range answers {
			racers.Go(func() {
				_, answers[i] = b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{
					At: deriveEventTime(9 + i), File: photo})
			})
		}
		racers.Wait()
		synctest.Wait()
		taken := 0
		for _, err := range answers {
			if err == nil {
				taken++
			} else if !errors.Is(err, errStagedTwice) {
				t.Errorf("a send answered %v; want it taken or refused as a second send of the file", err)
			}
		}
		if taken != 1 {
			t.Errorf("%d sends took the file; want one", taken)
		}
		if len(read) != 1 || !bytes.Equal(read[0], []byte(sink.Sentinel)) {
			t.Errorf("the network read the file %d times; want once, its %d bytes", len(read), len(sink.Sentinel))
		}
		if rows, err = b.readChatRows(t.Context(), dm); err != nil || len(rows.parts) != 2 ||
			rows.parts[1].Status != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Errorf("the chat holds %d rows, %v; want the message and one send, sent", len(rows.parts), err)
		}
		if left := listStagedFiles(t, media); len(left) != 0 {
			t.Errorf("the media directory holds %d files once the send left the outbox; want none", len(left))
		}
	})
}

// A chat erased with a send still in the outbox takes the send's staged file with it at once, not at the next start:
// the file holds the user's media, and the chat it was for is gone. So does a send the network refused temporarily,
// which the outbox let go with its file kept for a Retry. Another chat's waiting send keeps its file.
func TestAnErasedChatTakesItsSendsFiles(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	photos := makePhotoFeatures()
	n := &world{features: photos, media: media}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")),
		makeMessage(family, "g1", alice, 2, makeText("hi all"))); err != nil {
		t.Fatal(err)
	}
	b.matrix.HoldOutbox(b.login.ID)
	staged := map[networkid.PortalKey]string{}
	for i, key := range []networkid.PortalKey{dm, family} {
		rows, err := b.readChatRows(t.Context(), key)
		if err != nil {
			t.Fatal(err)
		}
		name, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
		if err != nil || !fits {
			t.Fatal(err)
		}
		photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
		rowid, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9 + i),
			File: photo})
		if err != nil {
			t.Fatal(err)
		}
		staged[key] = readSendStagedName(t, b.store, rowid)
	}
	failed := sendRefusedPhoto(t, b, dm)
	if left := listStagedFiles(t, media); len(left) != 3 {
		t.Fatalf("the media directory holds %d files before the erase; want the three photos'", len(left))
	}
	logged := b.errors.String()
	erase := &simplevent.ChatDelete{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventChatDelete, me, 3)}
	if res := b.login.QueueRemoteEvent(erase); !res.Success {
		t.Fatalf("the chat's erase was not handled: %v", res.Error)
	}
	if after := b.errors.String(); after != logged {
		t.Errorf("the erase logged errors: %s", strings.TrimPrefix(after, logged))
	}
	if _, err := b.readChatRows(t.Context(), dm); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("the erased chat reads back: %v", err)
	}
	if left := listStagedFiles(t, media); !slices.Equal(left, []string{staged[family]}) {
		t.Errorf("the media directory holds %d files, the family's send's among them: %t, the refused one's: %t; "+
			"want the family's alone", len(left), slices.Contains(left, staged[family]), slices.Contains(left, failed))
	}
}

// sendRefusedPhoto sends a photo to the chat key names that the network refuses temporarily, as writeSendOutcome writes
// that answer, and returns its staged file's name.
func sendRefusedPhoto(t *testing.T, b *bridged, key networkid.PortalKey) string {
	rows, err := b.readChatRows(t.Context(), key)
	if err != nil {
		t.Fatal(err)
	}
	name, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
	if err != nil || !fits {
		t.Fatal(err)
	}
	rowid, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(20),
		File: &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "refused.jpg", Mime: "image/jpeg"}})
	if err != nil {
		t.Fatal(err)
	}
	staged := readSendStagedName(t, b.store, rowid)
	pending, waiting := store.ReadOutboxStatuses()
	if err := b.store.Write(t.Context(), func(q *coredb.Queries) error {
		if err := q.FailPart(t.Context(), coredb.FailPartParams{Status: corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE,
			Rowid: rowid, ChatID: rows.chat.ID, Pending: pending, Waiting: waiting}); err != nil {
			return err
		}
		return q.ReleaseSend(t.Context(), rowid)
	}); err != nil {
		t.Fatal(err)
	}
	return staged
}

// A chat of a login bridgev2 deleted, as an unlink deletes it, leaves its rows to the account's erase, which deletes
// every chat of the account at once, but its sends' staged files go as bridgev2 deletes the chat.
func TestAnUnlinkedAccountsChatLeavesItsRowsToTheAccountsErase(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	photos := makePhotoFeatures()
	n := &world{features: photos, media: media}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	n.offline.Store(true) // the photo waits for its login to connect, holding its file
	rows, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	name, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
	if err != nil || !fits {
		t.Fatal(err)
	}
	photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
	if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9),
		File: photo}); err != nil {
		t.Fatal(err)
	}
	b.login.Delete(t.Context(), status.BridgeState{}, bridgev2.DeleteOpts{BlockingCleanup: true})
	if portal, err := b.bridge.GetExistingPortalByKey(t.Context(), dm); err != nil || portal != nil {
		t.Fatalf("bridgev2 kept the chat's portal %v (%v); want it deleted", portal, err)
	}
	if left := listStagedFiles(t, media); len(left) != 0 {
		t.Errorf("the media directory holds %d files after the chat's delete; want none", len(left))
	}
	if _, err := b.readChatRows(t.Context(), dm); err != nil {
		t.Errorf("the chat reads back %v before the account's erase; want its rows", err)
	}
	if err := b.store.DeleteAccount(t.Context(), testNetwork, string(login)); err != nil {
		t.Fatal(err)
	}
	if _, err := b.readChatRows(t.Context(), dm); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("the chat reads back %v after the account's erase; want no row", err)
	}
}

// errReader is a stream that fails after its first bytes.
type errReader struct{ read bool }

func (r *errReader) Read(p []byte) (int, error) {
	if r.read {
		return 0, io.ErrUnexpectedEOF
	}
	r.read = true
	return copy(p, sink.Sentinel), nil
}

// A file whose stream fails while it is staged is refused, and leaves nothing in the directory.
func TestAFileWhoseStreamFailsIsNotStaged(t *testing.T) {
	t.Parallel()
	media := t.TempDir()
	if name, _, err := New(nil, media, nil).WriteStaged(&errReader{}); !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Errorf("the file was staged as %q, %v; want the stream's error", name, err)
	}
	if left := listStagedFiles(t, media); len(left) != 0 {
		t.Errorf("the media directory holds %q; want nothing", left)
	}
}
