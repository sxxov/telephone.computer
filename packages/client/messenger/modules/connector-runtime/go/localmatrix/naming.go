package localmatrix

import (
	"encoding/base64"
	"strings"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
)

// ServerName is the device-local Matrix server name (C113). Every room, user,
// event and media identifier the local adapter mints ends with it.
const ServerName = "telephone.computer.local"

const OwnerID id.UserID = "@owner:" + ServerName

const botID id.UserID = "@bot:" + ServerName

// GhostMXID is the local Matrix user of one source user: the local profile
// the bridge publishes their name to is keyed by it.
func GhostMXID(userID networkid.UserID) id.UserID {
	return id.UserID("@ghost_" + base64.RawURLEncoding.EncodeToString([]byte(userID)) + ":" + ServerName)
}

// GhostUserID is the source user of a local ghost's Matrix user, the inverse
// of GhostMXID; false for any other Matrix user.
func GhostUserID(mxid string) (networkid.UserID, bool) {
	const prefix = "@ghost_"
	const suffix = ":" + ServerName
	if !strings.HasPrefix(mxid, prefix) || !strings.HasSuffix(mxid, suffix) {
		return "", false
	}
	decoded, err := base64.RawURLEncoding.DecodeString(strings.TrimSuffix(strings.TrimPrefix(mxid, prefix), suffix))
	if err != nil || len(decoded) == 0 {
		return "", false
	}
	return networkid.UserID(decoded), true
}

const bridgeIDPrefix = "telephone-computer-"

// WhatsAppBridgeID is BridgeID("whatsapp"), for SQL that names the bridge.
const WhatsAppBridgeID = bridgeIDPrefix + "whatsapp"

// BridgeID names the local bridge of one source network (C113).
func BridgeID(network string) networkid.BridgeID {
	return networkid.BridgeID(bridgeIDPrefix + network)
}

// eventDigestServer is a frozen digest input, not a name: local message event
// IDs hash a room ID that ended in this server name when they were first
// minted. Keeping the input lets a replayed message map to its stored event
// ID after upgrade 017 renamed the stored suffix to ServerName.
const eventDigestServer = "telephone.local"

// eventDigestRoom is the room ID that local message event IDs hash.
func eventDigestRoom(roomID string) string {
	return strings.TrimSuffix(roomID, ":"+ServerName) + ":" + eventDigestServer
}

// Identifiers written before upgrade 017 (C113 renamed them).
const (
	legacyServerName     = "telephone.local"
	legacyBridgeIDPrefix = "telephone-"
)

// BotUserID is the bridge bot's local user. Every room the bridge creates has
// it as a member, and it is not a person.
const BotUserID = botID
