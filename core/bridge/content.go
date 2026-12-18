package bridge

import (
	"encoding/json"

	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge/markup"
)

// rowContent is a message part's content as its row holds it.
type rowContent struct {
	kind   corev1.RowKind
	text   string
	markup markup.HTML
	media  string
}

// buildContent reads a part's Matrix content. A media part's text and markup are its caption's; its media is the
// content's media fields in upstream's own encoding, including the marks for GIFs, voice notes and view limits.
// The media names the network's file by content URI. A voice note also carries its length and waveform. A location's
// media holds its geo URI, thumbnail info and the plain-text body with the pin's name, address and link. Its row text
// stays empty so the fallback stays out of timeline text and search. Markup reaches a row only through markup.Sanitize.
//
// A part is a message unless the network marks it otherwise. A notice is one the network could pass on only in its
// own words, and is kept as a message is. A call is a part upstream marks with a call action: its media holds the
// action, which names the call's medium when the network does, and its text keeps upstream's body, so the inbox's
// preview and a quote show a call by the body upstream sent. Upstream marks other parts with actions too, such as a
// notice of missing history, so only a call's makes a call.
//
// A forwarded message, which the network's connector wraps whole in MSC4553 under a header of upstream's, makes the
// row the message itself makes, under forwardedNotice (markForwarded).
func buildContent(c *event.MessageEventContent, raw map[string]any) (rowContent, error) {
	if forwarded := c.MSC4553Forwarded.GetContent(); forwarded != nil {
		return buildContent(markForwarded(forwarded), raw)
	}
	if action := c.BeeperActionMessage; action != nil && action.Type == event.BeeperActionMessageCall {
		media, err := json.Marshal(&event.MessageEventContent{MsgType: c.MsgType, BeeperActionMessage: action})
		return rowContent{kind: corev1.RowKind_ROW_KIND_CALL, text: c.Body, media: string(media)}, err
	}
	body, err := convertContent(c, c.URL != "" || c.File != nil, raw)
	body.kind = corev1.RowKind_ROW_KIND_MESSAGE
	if c.MsgType == event.MsgNotice {
		body.kind = corev1.RowKind_ROW_KIND_NOTICE
	}
	return body, err
}

// forwardedNotice heads a forwarded message's row, in the words and markup mautrix-whatsapp used before it wrapped
// forwards in MSC4553: a row has no forward mark of its own, so the notice keeps a forward's rows as they were.
const (
	forwardedNotice       = "↷ Forwarded"
	forwardedNoticeMarkup = "<p><em>" + forwardedNotice + "</em></p>"
)

// markForwarded returns a copy of a forwarded message's content under forwardedNotice: above a text or a media
// message's caption, or as the caption of media with none. Any other kind, such as a location or a sticker, which
// carry no caption, takes no notice, as upstream's header leaves them too.
func markForwarded(original *event.MessageEventContent) *event.MessageEventContent {
	c := *original
	if !c.MsgType.IsMedia() && !c.MsgType.IsText() {
		return &c
	}
	if c.MsgType.IsMedia() && c.GetCaption() == "" {
		// The notice takes the body, which named the file, so the name moves to its own field.
		c.FileName, c.Body, c.FormattedBody = c.GetFileName(), forwardedNotice, forwardedNoticeMarkup
	} else {
		c.Body, c.FormattedBody = forwardedNotice+"\n\n"+c.Body,
			forwardedNoticeMarkup+formatHTML(c.GetFormattedCaption(), c.Body)
	}
	c.Format = event.FormatHTML
	return &c
}

// formatHTML is a text's markup: formatted where the network gave it, or the plain text as HTML.
func formatHTML(formatted, text string) string {
	if formatted != "" {
		return formatted
	}
	return event.TextToHTML(text)
}

// convertContent takes whether the content has media from hasMedia rather than from its media fields: a reply's
// copy of the message it replies to carries the media's kind and caption without the media.
func convertContent(c *event.MessageEventContent, hasMedia bool, raw map[string]any) (rowContent, error) {
	if c.MsgType == event.MsgLocation {
		media, err := json.Marshal(&event.MessageEventContent{MsgType: c.MsgType, GeoURI: c.GeoURI,
			Info: buildContentMedia(c.Info, false), Body: c.Body})
		return rowContent{media: string(media)}, err
	}
	if !hasMedia {
		var formatted markup.HTML
		if c.Format == event.FormatHTML && c.FormattedBody != "" {
			formatted = markup.Sanitize(c.FormattedBody)
		}
		return rowContent{text: c.Body, markup: formatted}, nil
	}
	audio := c.MSC1767Audio
	if audio != nil && audio.Duration < 0 {
		audio = &event.MSC1767Audio{Waveform: audio.Waveform}
	}
	// bridgev2 passes the connector's extra info separately from the parsed file info.
	extraInfo, _ := raw["info"].(map[string]any)
	gif, _ := extraInfo[string(event.CapMsgGIF)].(bool)
	media, err := json.Marshal(&event.MessageEventContent{MsgType: c.MsgType, URL: c.URL, File: c.File,
		Info: buildContentMedia(c.Info, c.MsgType == event.MsgVideo && gif), FileName: c.GetFileName(),
		MSC1767Audio: audio, MSC3245Voice: c.MSC3245Voice, BeeperViewLimited: c.BeeperViewLimited})
	if err != nil {
		return rowContent{}, err
	}
	var formatted markup.HTML
	if caption := c.GetFormattedCaption(); caption != "" {
		formatted = markup.Sanitize(caption)
	}
	return rowContent{text: c.GetCaption(), markup: formatted, media: string(media)}, nil
}

// buildContentMedia folds the raw GIF mark into the typed file info and keeps a negative length as none. bridgev2 keeps
// the file info it passed, so a copy takes the changes.
func buildContentMedia(info *event.FileInfo, gif bool) *event.FileInfo {
	if info == nil && !gif {
		return nil
	}
	var kept event.FileInfo
	if info != nil {
		kept = *info
	}
	kept.Duration = max(0, kept.Duration)
	kept.MauGIF = kept.MauGIF || gif
	return &kept
}

// quotedContent is a reply's copy of the message it replies to, as its row holds it: its sender, a person on the
// network or the user, and its content.
type quotedContent struct {
	sender string
	fromMe bool
	body   rowContent
}

// buildQuotedContent is the copy of its target that a reply's content carries, or none: the one its network sent with
// it, which bridgev2 puts in m.in_reply_to with its sender (a patch carried in third_party/patches). It is read here at
// the Matrix side's boundary: one that does not decode is none, so the reply still arrives, and quotes its target once
// the phone holds it. Its sender is the user, a ghost, or no one this side knows.
func buildQuotedContent(c *event.MessageEventContent) (quotedContent, error) {
	if c.RelatesTo == nil {
		return quotedContent{}, nil
	}
	reply := c.RelatesTo.InReplyTo
	copied, err := reply.GetQuote()
	if err != nil || copied == nil {
		return quotedContent{}, nil
	}
	body, err := convertContent(copied, copied.MsgType.IsMedia(), nil)
	if err != nil {
		return quotedContent{}, err
	}
	if reply.BeeperQuoteSender == UserID {
		return quotedContent{fromMe: true, body: body}, nil
	}
	sender, _ := parseGhostID(reply.BeeperQuoteSender)
	return quotedContent{sender: string(sender), body: body}, nil
}
