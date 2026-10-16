package mobile

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/url"
	"os"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/connector-runtime/localmatrix"
)

// Direct media on WhatsApp (M3d), through mautrix-whatsapp's own conversion
// and whatsmeow's own download, against fakeWhatsApp (whatsapp_server_test.go).

// mediaHints collects the onMediaChange hints the runtime sends the app.
type mediaHints struct {
	handles chan string
	chats   chan struct{}
}

func (hints *mediaHints) OnLocalChange(network, connectionID, generation string) {
	select {
	case hints.chats <- struct{}{}:
	default:
	}
}

func (hints *mediaHints) OnNativeEvent(name, payload string) {
	if name != "onMediaChange" {
		return
	}
	var change mediaChange
	if json.Unmarshal([]byte(payload), &change) == nil {
		hints.handles <- change.Handle
	}
}

// readMediaBack reads one handle through the bridge as the app does: once,
// then again after each hint that names it, until it stops loading.
func readMediaBack(t *testing.T, runtime *Runtime, hints *mediaHints, handle string) readMediaResponse {
	t.Helper()
	request := nativeRequest(t, runtime, map[string]any{"handle": handle})
	deadline := time.After(15 * time.Second)
	for {
		response := callNative[readMediaResponse](t, runtime, "readMedia", request)
		if response.State != mediaLoading {
			return response
		}
		for named := ""; named != handle; {
			select {
			case named = <-hints.handles:
			case <-deadline:
				t.Fatalf("no media hint for %s", handle)
			}
		}
	}
}

// expectMediaFile reads a handle back and checks the file holds want.
func expectMediaFile(t *testing.T, runtime *Runtime, hints *mediaHints, handle, mime string, want []byte) {
	t.Helper()
	response := readMediaBack(t, runtime, hints, handle)
	if response.State != mediaReady || response.Uri == nil || response.Mime == nil || *response.Mime != mime {
		t.Fatalf("read %s: %+v", handle, response)
	}
	location, err := url.Parse(*response.Uri)
	if err != nil || location.Scheme != "file" {
		t.Fatalf("media uri %q: %v", *response.Uri, err)
	}
	got, err := os.ReadFile(location.Path)
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("media file of %s: %d bytes, want %d (%v)", handle, len(got), len(want), err)
	}
}

func eventually[T any](t *testing.T, what string, check func() (T, bool)) T {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if value, ok := check(); ok {
			return value
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
	var zero T
	return zero
}

func drawPNG(t *testing.T, fill color.RGBA, width int) []byte {
	t.Helper()
	canvas := image.NewRGBA(image.Rect(0, 0, width, width/2))
	for y := range width / 2 {
		for x := range width {
			canvas.SetRGBA(x, y, color.RGBA{fill.R, fill.G ^ uint8(x), fill.B ^ uint8(y), 0xff})
		}
	}
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, canvas); err != nil {
		t.Fatal(err)
	}
	return encoded.Bytes()
}

// connectFakeWhatsApp links an account and connects it to the server.
func connectFakeWhatsApp(t *testing.T, server *fakeWhatsApp, runtime *Runtime, accountID string) *wa.WhatsAppClient {
	t.Helper()
	login := loadOfflineReplyDisplayLogin(t, runtime, accountID, types.NewJID(accountID+"99", types.HiddenUserServer))
	client, ok := login.Client.(*wa.WhatsAppClient)
	if !ok || client.Client == nil {
		t.Fatalf("WhatsApp login client = %T", login.Client)
	}
	client.Client.DangerousInternals().SetTransport(server.transport(), whatsmeow.SetProxyOptions{})
	login.Client.Connect(context.Background())
	eventually(t, "the WhatsApp login", func() (bool, bool) { return true, client.Client.IsLoggedIn() })
	return client
}

// createGroupRoom makes the group's portal and local room, as the bridge
// would have when the group first synced.
func createGroupRoom(t *testing.T, runtime *Runtime, accountID string, group types.JID) {
	t.Helper()
	createPortalRoom(t, runtime, accountID, group.String())
}

// createPortalRoom makes a portal and its local room, for any source.
func createPortalRoom(t *testing.T, runtime *Runtime, accountID, portalID string) {
	t.Helper()
	ctx := context.Background()
	key := networkid.PortalKey{ID: networkid.PortalID(portalID), Receiver: networkid.UserLoginID(accountID)}
	roomID := runtime.bridge.Matrix.GenerateDeterministicRoomID(key)
	if _, err := runtime.bridge.Matrix.BotIntent().CreateRoom(ctx, &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
		t.Fatal(err)
	}
	if err := runtime.bridge.DB.Portal.Insert(ctx, &database.Portal{BridgeID: runtime.bridge.ID, PortalKey: key, MXID: roomID,
		Name: "Media group", Metadata: runtime.bridge.Network.GetDBMetaTypes().Portal()}); err != nil {
		t.Fatal(err)
	}
}

func groupMessage(group, sender types.JID, id string, message *waE2E.Message) *events.Message {
	return &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: group, Sender: sender, IsGroup: true},
			ID:            types.MessageID(id), Timestamp: time.Now().Truncate(time.Second),
		},
		Message: message,
	}
}

func TestWhatsAppPhotosAndVoiceNotesBecomeHandlesThatReadBackThroughTheBridge(t *testing.T) {
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	hints := &mediaHints{handles: make(chan string, 64), chats: make(chan struct{}, 1)}
	runtime.SetLocalChangeSink(hints)
	accountID := "60123456850"
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	group := types.NewJID("120363412345678950", types.GroupServer)
	sender := types.NewJID("60123456851", types.DefaultUserServer)
	createGroupRoom(t, runtime, accountID, group)

	// whatsmeow encrypts and uploads each, as a sending phone does.
	ctx := context.Background()
	photo := drawPNG(t, color.RGBA{0xd9, 0x4f, 0x70, 0xff}, 64)
	sentPhoto, err := client.Client.Upload(ctx, photo, whatsmeow.MediaImage)
	if err != nil {
		t.Fatal(err)
	}
	voice := append([]byte("OggS"), bytes.Repeat([]byte{0x4f, 0x70}, 4096)...)
	sentVoice, err := client.Client.Upload(ctx, voice, whatsmeow.MediaAudio)
	if err != nil {
		t.Fatal(err)
	}
	client.Client.DangerousInternals().DispatchEvent(groupMessage(group, sender, "3EB0PHOTO", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
		URL: proto.String(sentPhoto.URL), DirectPath: proto.String(sentPhoto.DirectPath), MediaKey: sentPhoto.MediaKey,
		FileEncSHA256: sentPhoto.FileEncSHA256, FileSHA256: sentPhoto.FileSHA256, FileLength: proto.Uint64(sentPhoto.FileLength),
		Mimetype: proto.String("image/png"), Caption: proto.String("The lunch place"),
	}}))
	client.Client.DangerousInternals().DispatchEvent(groupMessage(group, sender, "3EB0VOICE", &waE2E.Message{AudioMessage: &waE2E.AudioMessage{
		URL: proto.String(sentVoice.URL), DirectPath: proto.String(sentVoice.DirectPath), MediaKey: sentVoice.MediaKey,
		FileEncSHA256: sentVoice.FileEncSHA256, FileSHA256: sentVoice.FileSHA256, FileLength: proto.Uint64(sentVoice.FileLength),
		Mimetype: proto.String("audio/ogg; codecs=opus"), PTT: proto.Bool(true), Seconds: proto.Uint32(3),
	}}))
	// A sticker is kept as a message too, where the local adapter used to
	// refuse its event type.
	client.Client.DangerousInternals().DispatchEvent(groupMessage(group, sender, "3EB0STICKER", &waE2E.Message{StickerMessage: &waE2E.StickerMessage{
		URL: proto.String(sentPhoto.URL), DirectPath: proto.String(sentPhoto.DirectPath), MediaKey: sentPhoto.MediaKey,
		FileEncSHA256: sentPhoto.FileEncSHA256, FileSHA256: sentPhoto.FileSHA256, FileLength: proto.Uint64(sentPhoto.FileLength),
		Mimetype: proto.String("image/webp"),
	}}))

	// Conversion fetched nothing: each is a handle with its kind.
	chatKey := localmatrix.ChatKey("whatsapp", accountID, group.String())
	timeline := eventually(t, "the three media messages", func() ([]timelineEvent, bool) {
		page := callNative[readTimelineResponse](t, runtime, "readTimeline", nativeRequest(t, runtime, map[string]any{"chatKey": chatKey, "limit": 10}))
		return page.Events, len(page.Events) == 3
	})
	if served := server.served(); served != 0 {
		t.Fatalf("conversion fetched %d media files", served)
	}
	stickerEvent, voiceEvent, photoEvent := timeline[0], timeline[1], timeline[2]
	if stickerEvent.Media == nil || stickerEvent.MediaKind == nil || *stickerEvent.MediaKind != "sticker" {
		t.Fatalf("sticker: %+v", stickerEvent)
	}
	if photoEvent.Media == nil || photoEvent.MediaKind == nil || *photoEvent.MediaKind != "image" || photoEvent.Text != "The lunch place" {
		t.Fatalf("photo message: %+v", photoEvent)
	}
	if voiceEvent.Media == nil || voiceEvent.MediaKind == nil || *voiceEvent.MediaKind != "voice" || voiceEvent.Text != "" {
		t.Fatalf("voice note: %+v", voiceEvent)
	}
	expectMediaFile(t, runtime, hints, *photoEvent.Media, "image/png", photo)
	expectMediaFile(t, runtime, hints, *voiceEvent.Media, "audio/ogg", voice)
	// A second read answers the file at once, without the source.
	again := callNative[readMediaResponse](t, runtime, "readMedia", nativeRequest(t, runtime, map[string]any{"handle": *photoEvent.Media}))
	if again.State != mediaReady {
		t.Fatalf("second read of a ready photo: %+v", again)
	}
}

func TestWhatsAppContactAndGroupAvatarsBecomeHandlesThatReadBackAndUpdate(t *testing.T) {
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	hints := &mediaHints{handles: make(chan string, 64), chats: make(chan struct{}, 1)}
	runtime.SetLocalChangeSink(hints)
	accountID := "60123456860"
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	group := types.NewJID("120363412345678960", types.GroupServer)
	contact := types.NewJID("60123456861", types.DefaultUserServer)
	createGroupRoom(t, runtime, accountID, group)
	client.Client.DangerousInternals().DispatchEvent(groupMessage(group, contact, "3EB0HELLO",
		&waE2E.Message{Conversation: proto.String("hello")}))
	chatKey := localmatrix.ChatKey("whatsapp", accountID, group.String())

	contactAvatar := func() (string, bool) {
		profiles := callNative[getProfilesResponse](t, runtime, "getProfiles",
			nativeRequest(t, runtime, map[string]any{"refs": []string{string(waid.MakeUserID(contact))}}))
		if len(profiles.Profiles) != 1 || profiles.Profiles[0].Avatar == nil {
			return "", false
		}
		return *profiles.Profiles[0].Avatar, true
	}
	groupAvatar := func() (string, bool) {
		for _, chat := range callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 10})).Chats {
			if chat.ChatKey == chatKey && chat.Avatar != nil {
				return *chat.Avatar, true
			}
		}
		return "", false
	}
	setPicture := func(jid types.JID, id string, data []byte) {
		server.setPicture(jid, id, data)
		client.Client.DangerousInternals().DispatchEvent(&events.Picture{JID: jid, Author: contact, PictureID: id, Timestamp: time.Now()})
	}

	face := drawPNG(t, color.RGBA{0x20, 0x4d, 0x75, 0xff}, 48)
	setPicture(contact, "1001", face)
	faceHandle := eventually(t, "the contact's avatar", contactAvatar)
	if served := server.served(); served != 0 {
		t.Fatalf("the avatar's sync fetched %d media files", served)
	}
	expectMediaFile(t, runtime, hints, faceHandle, "image/png", face)

	crest := drawPNG(t, color.RGBA{0x3a, 0x7d, 0x44, 0xff}, 48)
	setPicture(group, "2001", crest)
	crestHandle := eventually(t, "the group's avatar", groupAvatar)
	expectMediaFile(t, runtime, hints, crestHandle, "image/png", crest)

	// A new picture is a new handle, read back with the new bytes.
	newFace := drawPNG(t, color.RGBA{0xf2, 0xc1, 0x4e, 0xff}, 48)
	setPicture(contact, "1002", newFace)
	newFaceHandle := eventually(t, "the contact's new avatar", func() (string, bool) {
		handle, ok := contactAvatar()
		return handle, ok && handle != faceHandle
	})
	expectMediaFile(t, runtime, hints, newFaceHandle, "image/png", newFace)
	newCrest := drawPNG(t, color.RGBA{0x6b, 0xc4, 0xa6, 0xff}, 48)
	setPicture(group, "2002", newCrest)
	newCrestHandle := eventually(t, "the group's new avatar", func() (string, bool) {
		handle, ok := groupAvatar()
		return handle, ok && handle != crestHandle
	})
	expectMediaFile(t, runtime, hints, newCrestHandle, "image/png", newCrest)
}
