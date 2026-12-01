package bridge

import (
	"crypto/rand"
	"encoding/base64"
	"strconv"
	"strings"

	"database/sql"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
)

// bridgev2 keeps each Matrix id this side mints, in the network's file, and names a row by it in later calls. So each
// id is the key of the row it names, written so it reads back: a room id is its chat's id, and a message part's event
// id is the part's chat, network message id and part id, the key of its message row. Nothing maps one id to another,
// and nothing here reads bridgev2's tables.

// IDServerName is the server part of the Matrix ids this side mints. No homeserver serves it.
const IDServerName = "telephone.invalid"

var (
	// UserID is the user's own Matrix user, which bridgev2 sends as what any of the user's logins did on any device.
	UserID = id.NewUserID("user", IDServerName)
	// botID is the bridge bot, which bridgev2 makes rooms as.
	botID = id.NewUserID("bot", IDServerName)
)

// ghostPrefix starts a ghost's localpart.
const ghostPrefix = "ghost_"

// encodeIDField is one part of an id this side mints: base64url never holds the separator.
func encodeIDField(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }

// separator joins an id's fields.
const separator = "."

// splitIDFields reads an id's fields back, or reports false for an id this side never minted.
func splitIDFields(s string, n int) ([]string, bool) {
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

func formatChatRoomID(chat int64) id.RoomID {
	return id.RoomID("!" + strconv.FormatInt(chat, 10) + ":" + IDServerName)
}

// parseChatRoomID is the id of the chat a room is, or false for a room this side never made.
func parseChatRoomID(room id.RoomID) (int64, bool) {
	s, ok := strings.CutPrefix(string(room), "!")
	if !ok {
		return 0, false
	}
	s, ok = strings.CutSuffix(s, ":"+IDServerName)
	if !ok {
		return 0, false
	}
	chat, err := strconv.ParseInt(s, 10, 64)
	return chat, err == nil && chat > 0
}

// portalRoomPrefix starts the room id bridgev2 asks for when it makes a portal's room. The room made takes its chat's
// id instead; this one only tells CreateRoom which portal the room is for.
const portalRoomPrefix = "!portal" + separator

// formatPortalRoomID returns the room id bridgev2 asks for a portal's room by.
func formatPortalRoomID(key networkid.PortalKey) id.RoomID {
	return id.RoomID(portalRoomPrefix + encodeIDField(string(key.ID)) + separator + encodeIDField(string(key.Receiver)) + ":" +
		IDServerName)
}

// parsePortalRoomID is the portal a room id from formatPortalRoomID asks for, or false.
func parsePortalRoomID(room id.RoomID) (networkid.PortalKey, bool) {
	s, ok := strings.CutPrefix(string(room), portalRoomPrefix)
	if !ok {
		return networkid.PortalKey{}, false
	}
	s, ok = strings.CutSuffix(s, ":"+IDServerName)
	if !ok {
		return networkid.PortalKey{}, false
	}
	f, ok := splitIDFields(s, 2)
	if !ok || f[0] == "" {
		return networkid.PortalKey{}, false
	}
	return networkid.PortalKey{ID: networkid.PortalID(f[0]), Receiver: networkid.UserLoginID(f[1])}, true
}

// An event id's kind, its first character after the $.
const (
	partIDKind     = "p" // a message part: its chat, network message id and part id
	reactionIDKind = "r" // a reaction: its chat, message id, part id, sender and emoji id
	sendIDKind     = "c" // a send from this device: its chat and its row's rowid
	otherIDKind    = "x" // anything else, which no row is keyed by: random
)

// eventIDRef is what an event id this side minted names.
type eventIDRef struct {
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
	return id.EventID("$" + sendIDKind + strconv.FormatInt(chat, 10) + separator + strconv.FormatInt(rowid, 10))
}

// formatPartEventID returns the event id of a message part, the key of its row.
func formatPartEventID(chat int64, message networkid.MessageID, part networkid.PartID) id.EventID {
	return id.EventID("$" + partIDKind + strconv.FormatInt(chat, 10) + separator + encodeIDField(string(message)) + separator +
		encodeIDField(string(part)))
}

// formatReactionEventID returns the event id of one sender's reaction to a message part: bridgev2 keys a reaction by
// its part, sender and emoji id, so a sender's new reaction with the same emoji id replaces the last.
func formatReactionEventID(chat int64, message networkid.MessageID, part networkid.PartID, sender networkid.UserID,
	emoji networkid.EmojiID,
) id.EventID {
	return id.EventID("$" + reactionIDKind + strconv.FormatInt(chat, 10) + separator + encodeIDField(string(message)) +
		separator + encodeIDField(string(part)) + separator + encodeIDField(string(sender)) + separator + encodeIDField(string(emoji)))
}

// generateUnkeyedEventID returns a fresh event id for an event no row is keyed by, such as a state change or a
// redaction.
func generateUnkeyedEventID() id.EventID {
	return id.EventID("$" + otherIDKind + rand.Text())
}

// parseEventID reads an event id this side minted, or reports false for any other, or for one no row is keyed by.
func parseEventID(evt id.EventID) (eventIDRef, bool) {
	s, ok := strings.CutPrefix(string(evt), "$")
	if !ok || s == "" {
		return eventIDRef{}, false
	}
	kind, s := s[:1], s[1:]
	n := 0
	switch kind {
	case partIDKind:
		n = 2
	case reactionIDKind:
		n = 4
	case sendIDKind:
	default:
		return eventIDRef{}, false
	}
	chatText, rest, ok := strings.Cut(s, separator)
	if !ok {
		return eventIDRef{}, false
	}
	chat, err := strconv.ParseInt(chatText, 10, 64)
	if err != nil || chat <= 0 {
		return eventIDRef{}, false
	}
	if kind == sendIDKind {
		rowid, err := strconv.ParseInt(rest, 10, 64)
		return eventIDRef{kind: kind, chat: chat, rowid: rowid}, err == nil && rowid > 0
	}
	f, ok := splitIDFields(rest, n)
	if !ok {
		return eventIDRef{}, false
	}
	e := eventIDRef{kind: kind, chat: chat, message: f[0], part: f[1]}
	if kind == reactionIDKind {
		e.sender, e.emoji = f[2], f[3]
	}
	return e, true
}

// formatGhostID returns a ghost's Matrix user.
func formatGhostID(user networkid.UserID) id.UserID {
	return id.NewUserID(ghostPrefix+id.EncodeUserLocalpart(string(user)), IDServerName)
}

// parseGhostID is the network user a ghost's Matrix user is, or false for any other user.
func parseGhostID(user id.UserID) (networkid.UserID, bool) {
	localpart, server, err := user.Parse()
	if err != nil || server != IDServerName {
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

// ReadNumberFromIDs is a person's phone number, from the first of their tel: identifiers (bridgev2's
// UserInfo.Identifiers), which bridgev2 sorts and keeps only with phone_numbers_in_profile set; or "".
func ReadNumberFromIDs(identifiers []string) string {
	for _, identifier := range identifiers {
		if n, ok := strings.CutPrefix(identifier, "tel:"); ok {
			return n
		}
	}
	return ""
}

// formatSourceID is a network message id as a message row holds it.
func formatSourceID[T ~string](message T) sql.NullString {
	return sql.NullString{String: string(message), Valid: true}
}

// formatReplyPartID is the part of its target that a reply names, as its row keeps it: none, NULL, where bridgev2 names
// none, so the reply quotes the target's first part, as GetFirstOrSpecificPartByID finds it.
func formatReplyPartID(part *networkid.PartID) sql.NullString {
	if part == nil {
		return sql.NullString{}
	}
	return sql.NullString{String: string(*part), Valid: true}
}
