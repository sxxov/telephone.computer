package mobile

import (
	"context"
	"image/color"
	"testing"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// A chat's gallery and members (M14), read through the bridge after the
// source's own events made them.

func TestMembersOfAGroupComeFromTheBridgesRoomWithAdminsFirst(t *testing.T) {
	fixture := newChatFixture(t, "60123456904")
	club := fixture.joinGroup(t, "120363412345678931", groupSettings{topic: "Lunch", selfAdmin: true})
	peer := fixture.hearFromPeer(t, "2055550104")
	read := func(conversation string, extra map[string]any) readMembersResponse {
		fields := map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, conversation), "limit": 2}
		for key, value := range extra {
			fields[key] = value
		}
		return callNative[readMembersResponse](t, fixture.runtime, "readMembers", nativeRequest(t, fixture.runtime, fields))
	}
	// A group's chat key exists once it has a message.
	fixture.client.Client.DangerousInternals().DispatchEvent(groupMessage(club, fixture.self, "3EB0FIRST", &waE2E.Message{Conversation: proto.String("hi")}))
	fixture.waitFor(t, "the group's first message", `SELECT count(*) FROM local_event WHERE portal_id = ?`, club.String())

	creator := waid.MakeUserID(types.NewJID("20"+club.User[len(club.User)-8:], types.HiddenUserServer))
	first := read(club.String(), nil)
	if first.Total != 3 || len(first.Members) != 2 || first.Next == nil || *first.Next != 2 {
		t.Fatalf("first page = %+v", first)
	}
	if got := first.Members[0]; got.UserID != string(creator) || !got.Admin || got.Self {
		t.Fatalf("the group's creator leads: %+v", got)
	}
	if got := first.Members[1]; got.UserID != fixture.account || !got.Admin || !got.Self {
		t.Fatalf("the linked account follows as an admin: %+v", got)
	}
	last := read(club.String(), map[string]any{"after": *first.Next})
	if len(last.Members) != 1 || last.Next != nil || last.Members[0].Admin || last.Members[0].Self {
		t.Fatalf("last page = %+v", last)
	}
	if direct := read(peer.String(), nil); direct.Total != 0 || len(direct.Members) != 0 || direct.Next != nil {
		t.Fatalf("a direct chat has members %+v", direct)
	}
}

func TestGalleryShelvesOfAWhatsAppChatCountPhotosLinksAndFiles(t *testing.T) {
	fixture := newChatFixture(t, "60123456905")
	group := types.NewJID("120363412345678941", types.GroupServer)
	sender := types.NewJID("60123456906", types.DefaultUserServer)
	fixture.joinGroup(t, "120363412345678941", groupSettings{selfAdmin: true})
	ctx := context.Background()
	photo := drawPNG(t, color.RGBA{0xd9, 0x4f, 0x70, 0xff}, 64)
	sentPhoto, err := fixture.client.Client.Upload(ctx, photo, whatsmeow.MediaImage)
	if err != nil {
		t.Fatal(err)
	}
	document := []byte("Booked for 12:30. Bring the deposit slip.\n")
	sentDocument, err := fixture.client.Client.Upload(ctx, document, whatsmeow.MediaDocument)
	if err != nil {
		t.Fatal(err)
	}
	dispatch := func(id string, message *waE2E.Message) {
		fixture.client.Client.DangerousInternals().DispatchEvent(groupMessage(group, sender, id, message))
		time.Sleep(20 * time.Millisecond)
	}
	dispatch("3EB0TEXT", &waE2E.Message{Conversation: proto.String("no links here")})
	dispatch("3EB0PHOTO", &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
		URL: proto.String(sentPhoto.URL), DirectPath: proto.String(sentPhoto.DirectPath), MediaKey: sentPhoto.MediaKey,
		FileEncSHA256: sentPhoto.FileEncSHA256, FileSHA256: sentPhoto.FileSHA256, FileLength: proto.Uint64(sentPhoto.FileLength),
		Mimetype: proto.String("image/png"), Caption: proto.String("The place: https://example.com/menu."),
	}})
	dispatch("3EB0DOC", &waE2E.Message{DocumentMessage: &waE2E.DocumentMessage{
		URL: proto.String(sentDocument.URL), DirectPath: proto.String(sentDocument.DirectPath), MediaKey: sentDocument.MediaKey,
		FileEncSHA256: sentDocument.FileEncSHA256, FileSHA256: sentDocument.FileSHA256, FileLength: proto.Uint64(sentDocument.FileLength),
		Mimetype: proto.String("text/plain"), FileName: proto.String("notes.txt"),
	}})
	dispatch("3EB0LINK", &waE2E.Message{Conversation: proto.String("Map: www.example.org/map and https://example.com/a")})
	chatKey := localmatrix.ChatKey("whatsapp", fixture.account, group.String())
	read := func(tab string) readGalleryResponse {
		return eventually(t, "the "+tab+" shelf", func() (readGalleryResponse, bool) {
			page := callNative[readGalleryResponse](t, fixture.runtime, "readGallery",
				nativeRequest(t, fixture.runtime, map[string]any{"chatKey": chatKey, "tab": tab, "limit": 10}))
			return page, page.Counts.Media == 1 && page.Counts.Docs == 1 && page.Counts.Links == 2
		})
	}
	media := read("media")
	if len(media.Items) != 1 || media.Items[0].Event.Media == nil || media.Items[0].Event.MediaKind == nil ||
		*media.Items[0].Event.MediaKind != "image" || len(media.Items[0].Links) != 0 || media.NextBeforeSeq != nil {
		t.Fatalf("media shelf = %+v", media)
	}
	docs := read("docs")
	if len(docs.Items) != 1 || docs.Items[0].Event.MediaName == nil || *docs.Items[0].Event.MediaName != "notes.txt" {
		t.Fatalf("docs shelf = %+v", docs)
	}
	links := read("links")
	if len(links.Items) != 2 || len(links.Items[0].Links) != 2 || links.Items[0].Links[0] != "www.example.org/map" ||
		len(links.Items[1].Links) != 1 || links.Items[1].Links[0] != "https://example.com/menu" {
		t.Fatalf("links shelf = %+v", links)
	}
	// The photo's thumbnail is its media handle, read as any other.
	hints := &mediaHints{handles: make(chan string, 64), chats: make(chan struct{}, 1)}
	fixture.runtime.SetLocalChangeSink(hints)
	expectMediaFile(t, fixture.runtime, hints, *media.Items[0].Event.Media, "image/png", photo)
}
