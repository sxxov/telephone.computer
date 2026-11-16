// mautrix-whatsapp - A Matrix-WhatsApp puppeting bridge.
// Copyright (C) 2026 Tulir Asokan
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package msgconv

import (
	"context"
	"fmt"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

// ReplyQuoteKey is the extra content key for the copy of the replied-to message that a WhatsApp reply carries.
const ReplyQuoteKey = "fi.mau.reply_quote"

// ReplyQuote is the copy of the replied-to message that a WhatsApp reply carries (ContextInfo.QuotedMessage), which
// official clients render the quote from. It lets clients render the quote even when the replied-to message was never
// bridged, e.g. because it's older than the backfill window.
type ReplyQuote struct {
	Sender  id.UserID                  `json:"sender,omitempty"`
	Content *event.MessageEventContent `json:"content"`
}

// convertQuotedMessage converts the quoted copy of a message to Matrix content: the text, or the media's type, info
// and caption without the media itself. It returns nil for an empty quote (which the bridge itself used to send) or
// a message type that has no simple representation.
func (mc *MessageConverter) convertQuotedMessage(ctx context.Context, msg *waE2E.Message) *event.MessageEventContent {
	var mediaMsg MediaMessage
	switch {
	case msg == nil:
		return nil
	case msg.Conversation != nil, msg.ExtendedTextMessage != nil:
		content := &event.MessageEventContent{MsgType: event.MsgText, Body: msg.GetConversation()}
		if len(msg.GetExtendedTextMessage().GetText()) > 0 {
			content.Body = msg.GetExtendedTextMessage().GetText()
		}
		if content.Body == "" {
			return nil
		}
		mc.parseFormatting(content, false, false)
		return content
	case msg.ImageMessage != nil:
		mediaMsg = msg.ImageMessage
	case msg.StickerMessage != nil:
		mediaMsg = msg.StickerMessage
	case msg.VideoMessage != nil:
		mediaMsg = msg.VideoMessage
	case msg.PtvMessage != nil:
		mediaMsg = msg.PtvMessage
	case msg.AudioMessage != nil:
		mediaMsg = msg.AudioMessage
	case msg.DocumentMessage != nil:
		mediaMsg = msg.DocumentMessage
	case msg.LocationMessage != nil:
		return &event.MessageEventContent{
			MsgType: event.MsgLocation,
			Body:    msg.LocationMessage.GetName(),
			GeoURI:  fmt.Sprintf("geo:%.5f,%.5f", msg.LocationMessage.GetDegreesLatitude(), msg.LocationMessage.GetDegreesLongitude()),
		}
	case msg.ContactMessage != nil:
		fileName := fmt.Sprintf("%s.vcf", msg.ContactMessage.GetDisplayName())
		return &event.MessageEventContent{
			MsgType:  event.MsgFile,
			Body:     fileName,
			FileName: fileName,
			Info:     &event.FileInfo{MimeType: "text/vcard"},
		}
	default:
		return nil
	}
	prepared := prepareMediaMessage(mediaMsg).FillFileName()
	if prepared.Type == event.EventSticker {
		prepared.MsgType = event.MessageType(event.EventSticker.Type)
	}
	if extraInfo, ok := prepared.Extra["info"].(map[string]any); ok && extraInfo["fi.mau.gif"] == true {
		prepared.Info.MauGIF = true
	}
	if prepared.Body == "" {
		prepared.Body = prepared.FileName
	}
	return prepared.MessageEventContent
}
