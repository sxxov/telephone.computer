package readmodel

import (
	"strings"
	"testing"

	"telephone.computer/connector-runtime/localmatrix"
)

func mediaMessage(chat, id string, minute int, text, kind, handle string) localmatrix.InboundMessage {
	message := whatsAppMessage(chat, id, "wei", text, minute)
	message.MediaHandle, message.MediaKind = handle, kind
	return message
}

func galleryIDs(items []GalleryItem) []string {
	ids := make([]string, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.Event.MessageID)
	}
	return ids
}

func TestReadGalleryCountsAndPagesEachShelfOfOneChatOnly(t *testing.T) {
	fixture := openReadModelFixture(t)
	handle := func(n string) string { return "mxc://" + localmatrix.ServerName + "/" + strings.Repeat(n, 48) }
	chat := "club@g.us"
	fixture.save(t, whatsAppMessage(chat, "plain", "wei", "no links here", 1))
	fixture.save(t, mediaMessage(chat, "photo-1", 2, "the lunch place", "image", handle("a")))
	fixture.save(t, mediaMessage(chat, "video-1", 3, "", "video", handle("b")))
	fixture.save(t, mediaMessage(chat, "voice-1", 4, "", "voice", handle("c")))
	fixture.save(t, mediaMessage(chat, "sticker-1", 5, "", "sticker", handle("d")))
	fixture.save(t, mediaMessage(chat, "file-1", 6, "", "file", handle("e")))
	fixture.save(t, mediaMessage(chat, "file-2", 7, "the menu", "file", handle("f")))
	fixture.save(t, whatsAppMessage(chat, "link-1", "wei", "Menu: https://example.com/menu. Also www.example.org/map, thanks", 8))
	fixture.save(t, mediaMessage(chat, "photo-2", 9, "see http://pics.example/x?a=1&b=2)", "image", handle("g")))
	fixture.save(t, whatsAppMessage("other@g.us", "other-photo", "wei", "https://other.example", 10))
	chatKey := localmatrix.ChatKey("whatsapp", "owner", chat)

	read := func(tab string, before int64, limit int) Gallery {
		t.Helper()
		page, err := ReadGallery(fixture.ctx, fixture.readers, GalleryQuery{Network: "whatsapp", ChatKey: chatKey, Tab: tab, Before: before, Limit: limit, LinksPerMessage: 5})
		if err != nil || !page.Found {
			t.Fatalf("read %s: %+v, %v", tab, page, err)
		}
		return page
	}
	media := read(GalleryMedia, 0, 2)
	if media.Media != 3 || media.Links != 2 || media.Docs != 2 {
		t.Fatalf("counts = %d media, %d links, %d docs; want 3, 2, 2", media.Media, media.Links, media.Docs)
	}
	if got := galleryIDs(media.Items); len(got) != 2 || got[0] != "photo-2" || got[1] != "video-1" || !media.More {
		t.Fatalf("first media page %v more=%v", got, media.More)
	}
	older := read(GalleryMedia, media.Items[1].Event.Sequence, 2)
	if got := galleryIDs(older.Items); len(got) != 1 || got[0] != "photo-1" || older.More {
		t.Fatalf("second media page %v more=%v", got, older.More)
	}
	if first := media.Items[0].Event; first.Media == nil || first.MediaKind == nil || *first.MediaKind != "image" {
		t.Fatalf("a media item names its handle and kind: %+v", first)
	}
	docs := read(GalleryDocs, 0, 10)
	if got := galleryIDs(docs.Items); len(got) != 2 || got[0] != "file-2" || got[1] != "file-1" {
		t.Fatalf("docs shelf %v", got)
	}
	links := read(GalleryLinks, 0, 10)
	if got := galleryIDs(links.Items); len(got) != 2 || got[0] != "photo-2" || got[1] != "link-1" {
		t.Fatalf("links shelf %v", got)
	}
	// The sentence's own punctuation is not part of a link, and a message
	// shows each link in order.
	if got := links.Items[1].Links; len(got) != 2 || got[0] != "https://example.com/menu" || got[1] != "www.example.org/map" {
		t.Fatalf("links of one message %v", got)
	}
	if got := links.Items[0].Links; len(got) != 1 || got[0] != "http://pics.example/x?a=1&b=2" {
		t.Fatalf("links of a captioned photo %v", got)
	}
}

func TestReadGalleryDropsRemovedMessagesAndRejectsBadQueries(t *testing.T) {
	fixture := openReadModelFixture(t)
	chat := "club@g.us"
	handle := "mxc://" + localmatrix.ServerName + "/" + strings.Repeat("a", 48)
	fixture.save(t, mediaMessage(chat, "photo-1", 1, "", "image", handle))
	fixture.save(t, whatsAppMessage(chat, "link-1", "wei", "https://example.com", 2))
	chatKey := localmatrix.ChatKey("whatsapp", "owner", chat)
	fixture.exec(t, `UPDATE local_event SET text = '', media_handle = '' WHERE message_id IN ('photo-1', 'link-1')`)
	page, err := ReadGallery(fixture.ctx, fixture.readers, GalleryQuery{Network: "whatsapp", ChatKey: chatKey, Tab: GalleryMedia, Limit: 5, LinksPerMessage: 5})
	if err != nil || page.Media != 0 || page.Links != 0 || len(page.Items) != 0 {
		t.Fatalf("a removed photo and link stay on the shelves: %+v, %v", page, err)
	}
	for _, bad := range []GalleryQuery{
		{Network: "whatsapp", ChatKey: chatKey, Tab: "starred", Limit: 5, LinksPerMessage: 5},
		{Network: "whatsapp", ChatKey: chatKey, Tab: GalleryMedia, Limit: 0, LinksPerMessage: 5},
		{Network: "whatsapp", ChatKey: chatKey, Tab: GalleryMedia, Limit: 5, Before: -1, LinksPerMessage: 5},
		{Network: "whatsapp", ChatKey: chatKey, Tab: GalleryLinks, Limit: 5},
	} {
		if _, err := ReadGallery(fixture.ctx, fixture.readers, bad); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
	missing, err := ReadGallery(fixture.ctx, fixture.readers, GalleryQuery{Network: "whatsapp", ChatKey: strings.Repeat("0", 64), Tab: GalleryDocs, Limit: 5, LinksPerMessage: 5})
	if err != nil || missing.Found {
		t.Fatalf("an unknown chat = %+v, %v", missing, err)
	}
}
