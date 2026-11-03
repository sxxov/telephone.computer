// Package chatkey names chats the same way on the phone and on the server. Its inputs are bridgev2's identities: the
// network's id, the user login's id and the portal's id.
//
// Chat keys and canonical ids are personal data. They are SHA-256 hashes of account and conversation ids with no
// secret key, so anyone who knows an account id can reverse one by hashing candidate phone numbers. They identify the
// people a user chats with: never log them or send them to Sentry (NF-12). Window keys also digest random message
// ids, so they are safe to log.
package chatkey

import (
	"strings"

	"telephone.computer/shared/digest"
)

const (
	keyDomain       = "chat_key.v1"
	canonicalDomain = "canonical_chat.v1"
)

// Of is the chat key: one chat as one linked account sees it, so the same WhatsApp group has a different key on each
// member's account. It is the digest of [network, accountID, null, conversationID]. The null is a realm no network
// ever filled; it stays so that keys keep the values both former implementations agreed on.
func Of(network, accountID, conversationID string) string {
	return digest.Sum(keyDomain, []any{network, accountID, nil, conversationID})
}

// CanonicalID is the conversation every participant shares, so members of one WhatsApp group on different accounts
// share its suggestion targets and doorbells. A WhatsApp group's JID names the group itself, the same for every
// member; a direct chat's conversation id is the other party, different on each side, and other networks' thread ids
// are not known to be global. So a WhatsApp group is named by its network and JID, and any other chat is its own
// chat key.
func CanonicalID(network, accountID, conversationID string) string {
	if network != "whatsapp" || !strings.HasSuffix(conversationID, "@g.us") {
		return Of(network, accountID, conversationID)
	}
	return digest.Sum(canonicalDomain, []any{network, nil, conversationID})
}
