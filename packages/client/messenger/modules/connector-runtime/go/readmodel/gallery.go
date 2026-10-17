package readmodel

import (
	"context"
	"database/sql"
	"fmt"
	"math"
	"regexp"
	"strings"
)

// The three shelves of a chat's gallery (M14): photos and videos, messages
// with a link, and files.
const (
	GalleryMedia = "media"
	GalleryLinks = "links"
	GalleryDocs  = "docs"
)

// galleryFilters is the condition of each shelf on a message row `e`. A
// removed message has no text and no media handle left, so it falls out of
// each by itself. Attachments stored before kinds were kept show as files.
var galleryFilters = map[string]string{
	GalleryMedia: `e.media_handle != '' AND e.media_kind IN ('image', 'video')`,
	GalleryDocs:  `e.media_handle != '' AND e.media_kind IN ('file', '')`,
	GalleryLinks: `(instr(e.text, 'http://') > 0 OR instr(e.text, 'https://') > 0 OR instr(lower(e.text), 'www.') > 0)`,
}

// GalleryQuery reads one page of one shelf, newest first.
type GalleryQuery struct {
	Network string
	ChatKey string
	// Tab is GalleryMedia, GalleryLinks or GalleryDocs.
	Tab string
	// Before is exclusive; zero reads from the newest message.
	Before int64
	Limit  int
	// LinksPerMessage bounds the links one message of the links shelf names.
	LinksPerMessage int
}

// GalleryItem is one message of a shelf. Links lists the web addresses in a
// message of the links shelf, in the order they appear.
type GalleryItem struct {
	Event Event
	Links []string
}

// Gallery is one page of a shelf with the size of all three. More reports
// that older messages remain on the shelf.
type Gallery struct {
	Found              bool
	Media, Links, Docs int64
	Items              []GalleryItem
	More               bool
}

var linkPattern = regexp.MustCompile(`(?i)\b(?:https?://|www\.)[^\s<>"']+`)

// linksIn lists the web addresses in a text: at most `most`,
// without the punctuation that ends a sentence around them.
func linksIn(text string, most int) []string {
	links := []string{}
	for _, found := range linkPattern.FindAllString(text, most) {
		link := strings.TrimRight(found, ".,;:!?)]}")
		if link != "" {
			links = append(links, link)
		}
	}
	return links
}

// ReadGallery counts a chat's three shelves and pages one of them. It reads
// the local read model only: each message is one row in the chat's sequence
// order, and the media shelves are the rows with an attachment.
func ReadGallery(ctx context.Context, db *sql.DB, query GalleryQuery) (Gallery, error) {
	filter, ok := galleryFilters[query.Tab]
	if !ok || query.Limit < 1 || query.Before < 0 || query.LinksPerMessage < 1 {
		return Gallery{}, ErrInvalidQuery
	}
	before := query.Before
	if before == 0 {
		before = math.MaxInt64
	}
	var page Gallery
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, found, err := readChat(ctx, txn, query.Network, query.ChatKey)
		if err != nil || !found {
			return err
		}
		page.Found = true
		for tab, count := range map[string]*int64{GalleryMedia: &page.Media, GalleryLinks: &page.Links, GalleryDocs: &page.Docs} {
			err := txn.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_event AS e
				WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
					AND e.revision_id IN ('', '0') AND `+galleryFilters[tab],
				query.Network, chat.accountID, chat.portalID, chat.receiverID).Scan(count)
			if err != nil {
				return fmt.Errorf("count the %s shelf: %w", tab, err)
			}
		}
		events, err := readEvents(ctx, txn, `SELECT `+eventColumns+` FROM local_event AS e
			WHERE e.network = ? AND e.account_id = ? AND e.portal_id = ? AND e.receiver_id = ?
				AND e.sequence < ? AND e.revision_id IN ('', '0') AND `+filter+`
			ORDER BY e.sequence DESC LIMIT ?`,
			query.Network, chat.accountID, chat.portalID, chat.receiverID, before, query.Limit+1)
		if err != nil {
			return err
		}
		if len(events) > query.Limit {
			events, page.More = events[:query.Limit], true
		}
		page.Items = make([]GalleryItem, 0, len(events))
		for _, event := range events {
			item := GalleryItem{Event: event, Links: []string{}}
			if query.Tab == GalleryLinks {
				item.Links = linksIn(event.Text, query.LinksPerMessage)
			}
			page.Items = append(page.Items, item)
		}
		return nil
	})
	if err != nil {
		return Gallery{}, err
	}
	return page, nil
}
