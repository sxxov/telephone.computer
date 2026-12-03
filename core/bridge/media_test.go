package bridge

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/sensitive"
)

// A file the user sends from this device reaches the network's connector as a Matrix client sends one: of its kind,
// its body the caption or, with none, the file's name, with the file's name, type, size and pixels; and the connector
// reads the file from this device through its content URI. The send's row holds the caption as its text and the media
// as the connector's own media rows do, and ends sent.
func TestAFileSendReachesTheNetworkWithTheFileOnThisDevice(t *testing.T) {
	t.Parallel()
	for name, caption := range map[string]string{"with a caption": "look", "with no caption": ""} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			media := t.TempDir()
			var got *event.MessageEventContent
			var read []byte
			var b *bridged
			// A network that takes JPEG photos with captions.
			photos := event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
				MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported},
				Caption:   event.CapLevelFullySupported,
			}}}
			n := &world{features: photos, media: media, send: func(msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse,
				error,
			) {
				got = msg.Content
				var err error
				read, err = b.bridge.Bot.DownloadMedia(t.Context(), msg.Content.URL, msg.Content.File)
				if err != nil {
					return nil, err
				}
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: deriveEventTime(9)}}, nil
			}}
			var err error
			if b, err = start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			// Staged once the bridge has started, as the app stages a file to send it.
			if err := os.WriteFile(filepath.Join(media, "photo.jpg"), []byte(sink.Sentinel), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			rows, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{Body: caption, At: deriveEventTime(9),
				File: &OutboxFile{
					Kind: event.MsgImage, Staged: "photo.jpg", Name: "photo.jpg", Mime: "image/jpeg", Width: 640, Height: 480,
				}}); err != nil {
				t.Fatal(err)
			}
			wantBody := caption
			if caption == "" {
				wantBody = "photo.jpg"
			}
			if got == nil || got.MsgType != event.MsgImage || got.Body != wantBody || got.FileName != "photo.jpg" ||
				got.Info == nil || got.Info.MimeType != "image/jpeg" || got.Info.Size != len(sink.Sentinel) ||
				got.Info.Width != 640 || got.Info.Height != 480 {
				t.Errorf("the connector got %+v; want an image %q of photo.jpg, its type, size and pixels", got, wantBody)
			}
			if !bytes.Equal(read, []byte(sink.Sentinel)) {
				t.Errorf("the connector read %d bytes of the file; want the %d on this device", len(read),
					len(sink.Sentinel))
			}
			if rows, err = b.readChatRows(t.Context(), dm); err != nil {
				t.Fatal(err)
			}
			last := rows.parts[len(rows.parts)-1]
			if last.Text != caption || last.MediaJson == "" || last.Status != corev1.MessageStatus_MESSAGE_STATUS_SENT {
				t.Errorf("the send's row is %q with media %q, %s; want %q with its media, sent", last.Text,
					last.MediaJson, last.Status, caption)
			}
		})
	}
}

// The outbox sends only a regular file in its media directory, by its name there: a path out of the directory, a
// symlink, a device and a pipe are each refused when the user sends it, and when the network's connector reads it, at
// once, so none reads another file of the device or a read that never ends.
func TestTheOutboxSendsOnlyARegularFileInItsMediaDirectory(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		staged string
		make   func(dir string) error
	}{
		"a path out of the directory": {staged: "../core.sqlite", make: func(dir string) error {
			return os.WriteFile(filepath.Join(dir, "..", "core.sqlite"), []byte(sink.Sentinel), 0o600)
		}},
		"a device": {staged: "/dev/zero"},
		"a symlink": {staged: "photo.jpg", make: func(dir string) error {
			return os.Symlink("/dev/zero", filepath.Join(dir, "photo.jpg"))
		}},
		"a pipe": {staged: "photo.jpg", make: func(dir string) error {
			return syscall.Mkfifo(filepath.Join(dir, "photo.jpg"), 0o600)
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			media := filepath.Join(t.TempDir(), "media")
			if err := os.Mkdir(media, 0o700); err != nil {
				t.Fatal(err)
			}
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{media: media})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if tc.make != nil {
				if err := tc.make(media); err != nil {
					t.Fatal(err)
				}
			}
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			rows, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9),
				File: &OutboxFile{Kind: event.MsgImage, Staged: tc.staged, Name: "photo.jpg", Mime: "image/jpeg"}}); err == nil {
				t.Error("the send of it was taken")
			}
			// The error quotes nothing of the file, its name included.
			if data, err := b.bridge.Bot.DownloadMedia(t.Context(), formatFileURI(tc.staged), nil); err == nil ||
				err.Error() != sensitive.Redacted {
				t.Errorf("the connector read %d bytes of it, %v; want %q", len(data), err, sensitive.Redacted)
			}
		})
	}
}

// Once a file send leaves the outbox, the network having taken or refused it, its staged file is deleted and its
// row's media names no file: the row keeps the media's kind, name and size, and its URL is gone.
func TestAFileSendLeavingTheOutboxDeletesItsStagedFile(t *testing.T) {
	t.Parallel()
	for name, refused := range map[string]bool{"the network takes it": false, "the network refuses it": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			media := t.TempDir()
			photos := event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {
				MimeTypes: map[string]event.CapabilitySupportLevel{"image/jpeg": event.CapLevelFullySupported},
			}}}
			n := &world{features: photos, media: media, send: func(*bridgev2.MatrixMessage) (
				*bridgev2.MatrixMessageResponse, error,
			) {
				if refused {
					return nil, errors.New("refused")
				}
				return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
					Timestamp: deriveEventTime(9)}}, nil
			}}
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), n)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			staged := filepath.Join(media, "photo.jpg")
			if err := os.WriteFile(staged, []byte(sink.Sentinel), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
				t.Fatal(err)
			}
			rows, err := b.readChatRows(t.Context(), dm)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9),
				File: &OutboxFile{Kind: event.MsgImage, Staged: "photo.jpg", Name: "photo.jpg", Mime: "image/jpeg"}}); err != nil {
				t.Fatal(err)
			}
			if _, err := os.Lstat(staged); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("the staged file is still there: %v", err)
			}
			if rows, err = b.readChatRows(t.Context(), dm); err != nil {
				t.Fatal(err)
			}
			var kept event.MessageEventContent
			last := rows.parts[len(rows.parts)-1]
			if err := json.Unmarshal([]byte(last.MediaJson), &kept); err != nil || kept.URL != "" ||
				kept.MsgType != event.MsgImage || kept.FileName != "photo.jpg" || kept.Info.Size != len(sink.Sentinel) {
				t.Errorf("the row's media is %q, %v; want the photo's kind, name and size, naming no file",
					last.MediaJson, err)
			}
		})
	}
}

// A send's media the outbox cannot read back from its row fails the send with an error that quotes none of it.
func TestAnUnreadableSendsMediaFailsRedacted(t *testing.T) {
	t.Parallel()
	_, err := buildMessageEvent(1, 1, rowContent{media: "{" + sink.Sentinel}, OutboxPart{}, deriveEventTime(9))
	if want := "send: " + sensitive.Redacted; err == nil || err.Error() != want {
		t.Errorf("the send answered %v; want %q", err, want)
	}
}
