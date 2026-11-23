package bridge

import (
	"crypto/rand"
	"encoding/base64"
	"strconv"
	"strings"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
)

// bridgev2 keeps each Matrix id this side mints, in the network's file, and names a row by it in later calls. So each
// id is the key of the row it names, written so it reads back: a room id is its chat's id, and a message part's event
// id is the part's chat, network message id and part id, the key of its message row. Nothing maps one id to another,
// and nothing here reads bridgev2's tables.

// ServerName is the server part of the Matrix ids this side mints. No homeserver serves it.
const ServerName = "telephone.invalid"

var (
	// UserID is the user's own Matrix user, which bridgev2 sends as what any of the user's logins did on any device.
	UserID = id.NewUserID("user", ServerName)
	// botID is the bridge bot, which bridgev2 makes rooms as.
	botID = id.NewUserID("bot", ServerName)
)

// ghostPrefix starts a ghost's localpart.
const ghostPrefix = "ghost_"

// field is one part of an id this side mints: base64url never holds the separator.
func field(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }

// separator joins an id's fields.
const separator = "."

// fields reads an id's fields back, or reports false for an id this side never minted.
func fields(s string, n int) ([]string, bool) {
	parts := strings.Split(s, separator)
	if len(parts) != n {
		return nil, false
	}
	for i, p := range parts {
		b, err := base64.RawURLEncoding.DecodeString(p)
		if err != nil {
			return nil, false
		}
		parts[i] = string(b)
	}
	return parts, true
}

// roomID is the room of the chat whose id is chat.
func roomID(chat int64) id.RoomID {
	return id.RoomID("!" + strconv.FormatInt(chat, 10) + ":" + ServerName)
}

// chatOf is the id of the chat a room is, or false for a room this side never made.
func chatOf(room id.RoomID) (int64, bool) {
	s, ok := strings.CutPrefix(string(room), "!")
	if !ok {
		return 0, false
	}
	s, ok = strings.CutSuffix(s, ":"+ServerName)
	if !ok {
		return 0, false
	}
	chat, err := strconv.ParseInt(s, 10, 64)
	return chat, err == nil && chat > 0
}

// portalRoomPrefix starts the room id bridgev2 asks for when it makes a portal's room. The room made takes its chat's
// id instead; this one only tells CreateRoom which portal the room is for.
const portalRoomPrefix = "!portal" + separator

// portalRoomID is the room id bridgev2 asks for a portal's room by.
func portalRoomID(key networkid.PortalKey) id.RoomID {
	return id.RoomID(portalRoomPrefix + field(string(key.ID)) + separator + field(string(key.Receiver)) + ":" +
		ServerName)
}

// portalOf is the portal a room id from portalRoomID asks for, or false.
func portalOf(room id.RoomID) (networkid.PortalKey, bool) {
	s, ok := strings.CutPrefix(string(room), portalRoomPrefix)
	if !ok {
		return networkid.PortalKey{}, false
	}
	s, ok = strings.CutSuffix(s, ":"+ServerName)
	if !ok {
		return networkid.PortalKey{}, false
	}
	f, ok := fields(s, 2)
	if !ok || f[0] == "" {
		return networkid.PortalKey{}, false
	}
	return networkid.PortalKey{ID: networkid.PortalID(f[0]), Receiver: networkid.UserLoginID(f[1])}, true
}

// An event id's kind, its first character after the $.
const (
	partEvent     = "p" // a message part: its chat, network message id and part id
	reactionEvent = "r" // a reaction: its chat, message id, part id, sender and emoji id
	sendEvent     = "c" // a send from this device: its chat and its row's rowid
	otherEvent    = "x" // anything else, which no row is keyed by: random
)

// eventRef is what an event id this side minted names.
type eventRef struct {
	kind                         string
	chat                         int64
	message, part, sender, emoji string
	// rowid is a send's row, which no network id names until the network takes it.
	rowid int64
}

// SendEventID is the event id of a send from this device, which the outbox gives the message event it queues for
// bridgev2 (Bridge.QueueMatrixEvent): the chat and the rowid of the send's row, which bridgev2 names in the send's
// message status (Connector.SendMessageStatus).
func SendEventID(chat, rowid int64) id.EventID {
	return id.EventID("$" + sendEvent + strconv.FormatInt(chat, 10) + separator + strconv.FormatInt(rowid, 10))
}

// partEventID is the event id of a message part, the key of its row.
func partEventID(chat int64, message networkid.MessageID, part networkid.PartID) id.EventID {
	return id.EventID("$" + partEvent + strconv.FormatInt(chat, 10) + separator + field(string(message)) + separator +
		field(string(part)))
}

// reactionEventID is the event id of one sender's reaction to a message part: bridgev2 keys a reaction by its part,
// sender and emoji id, so a sender's new reaction with the same emoji id replaces the last.
func reactionEventID(chat int64, message networkid.MessageID, part networkid.PartID, sender networkid.UserID,
	emoji networkid.EmojiID,
) id.EventID {
	return id.EventID("$" + reactionEvent + strconv.FormatInt(chat, 10) + separator + field(string(message)) +
		separator + field(string(part)) + separator + field(string(sender)) + separator + field(string(emoji)))
}

// otherEventID is a fresh event id for an event no row is keyed by, such as a state change or a redaction.
func otherEventID() id.EventID {
	return id.EventID("$" + otherEvent + rand.Text())
}

// eventOf reads an event id this side minted, or reports false for any other, or for one no row is keyed by.
func eventOf(evt id.EventID) (eventRef, bool) {
	s, ok := strings.CutPrefix(string(evt), "$")
	if !ok || s == "" {
		return eventRef{}, false
	}
	kind, s := s[:1], s[1:]
	n := 0
	switch kind {
	case partEvent:
		n = 2
	case reactionEvent:
		n = 4
	case sendEvent:
	default:
		return eventRef{}, false
	}
	chatText, rest, ok := strings.Cut(s, separator)
	if !ok {
		return eventRef{}, false
	}
	chat, err := strconv.ParseInt(chatText, 10, 64)
	if err != nil || chat <= 0 {
		return eventRef{}, false
	}
	if kind == sendEvent {
		rowid, err := strconv.ParseInt(rest, 10, 64)
		return eventRef{kind: kind, chat: chat, rowid: rowid}, err == nil && rowid > 0
	}
	f, ok := fields(rest, n)
	if !ok {
		return eventRef{}, false
	}
	e := eventRef{kind: kind, chat: chat, message: f[0], part: f[1]}
	if kind == reactionEvent {
		e.sender, e.emoji = f[2], f[3]
	}
	return e, true
}

// ghostID is a ghost's Matrix user.
func ghostID(user networkid.UserID) id.UserID {
	return id.NewUserID(ghostPrefix+id.EncodeUserLocalpart(string(user)), ServerName)
}

// ghostOf is the network user a ghost's Matrix user is, or false for any other user.
func ghostOf(user id.UserID) (networkid.UserID, bool) {
	localpart, server, err := user.Parse()
	if err != nil || server != ServerName {
		return "", false
	}
	encoded, ok := strings.CutPrefix(localpart, ghostPrefix)
	if !ok {
		return "", false
	}
	decoded, err := id.DecodeUserLocalpart(encoded)
	if err != nil {
		return "", false
	}
	return networkid.UserID(decoded), true
}

// contentURI is the content URI of a network's media, which the network fetches on demand (bridgev2's direct media):
// its media id is the network's, in base64url, whose alphabet a media id allows.
func contentURI(media networkid.MediaID) id.ContentURIString {
	return id.ContentURI{Homeserver: ServerName, FileID: base64.RawURLEncoding.EncodeToString(media)}.CUString()
}

// fileServer is the server part of the content URI of a file on this device that the user sends (fileURI), which no
// network's media (contentURI) shares.
const fileServer = "file." + ServerName

// fileURI is the content URI of the file at path on this device, which the user sends: its path, in base64url.
func fileURI(path string) id.ContentURIString {
	return id.ContentURI{Homeserver: fileServer, FileID: field(path)}.CUString()
}

// fileOf is the path of the file on this device a content URI names, or false.
func fileOf(uri id.ContentURIString) (string, bool) {
	parsed, err := uri.Parse()
	if err != nil || parsed.Homeserver != fileServer {
		return "", false
	}
	b, err := base64.RawURLEncoding.DecodeString(parsed.FileID)
	return string(b), err == nil && len(b) > 0
}

// mediaOf is the network media a content URI names, or false.
func mediaOf(uri id.ContentURIString) (networkid.MediaID, bool) {
	parsed, err := uri.Parse()
	if err != nil || parsed.Homeserver != ServerName {
		return nil, false
	}
	b, err := base64.RawURLEncoding.DecodeString(parsed.FileID)
	return networkid.MediaID(b), err == nil && len(b) > 0
}

// Number is a person's phone number, from the first of their tel: identifiers (bridgev2's UserInfo.Identifiers),
// which bridgev2 sorts and keeps only with phone_numbers_in_profile set; or "".
func Number(identifiers []string) string {
	for _, identifier := range identifiers {
		if n, ok := strings.CutPrefix(identifier, "tel:"); ok {
			return n
		}
	}
	return ""
}
