// Package chatkey names chats the same way on the phone and on the server. Its inputs are bridgev2's identities: the
// network's id, the user login's id and the portal's id.
//
// Chat keys and canonical ids are personal data. They are SHA-256 hashes of account and conversation ids with no
// secret key, so anyone who knows an account id can reverse one by hashing candidate phone numbers. They identify the
// people a user chats with: never log them or send them to Sentry (NF-12). Window keys digest them too, with message
// ids that can count up or encode a time, so they are identifiers alike.
package chatkey

import "telephone.computer/shared/digest"

// Of is the chat key: one chat as one linked account sees it, so the same WhatsApp group has a different key on each
// member's account. It is the digest of [network, accountID, null, conversationID]. The null is a realm no network
// ever filled; it stays so that keys keep the values both former implementations agreed on.
func Of(network, accountID, conversationID string) string {
	return digest.Sum(digest.ChatKey, []any{network, accountID, nil, conversationID})
}

// CanonicalID is the conversation every participant shares, so members of one group on different accounts share its
// suggestion targets and doorbells. Whether a conversation is shared is the network connector's call, which bridgev2
// carries in the portal's key: shared is PortalKey.Receiver == "". The core reads it from its chat row, where the
// Matrix side writes it as it makes the chat's room, and never takes it from a client. A shared portal's id names the
// conversation itself, the same for every member's login (a WhatsApp group's or Channel's JID, a Messenger group's
// thread id), so it is named by its network and portal id. A portal with a receiver is one login's view of a conversation, such as a direct chat, whose
// id is the other party and differs on each side, so it is its own chat key. Connectors give every portal a receiver
// when the bridge's split_portals is set, which would share nothing.
func CanonicalID(network, accountID, conversationID string, shared bool) string {
	if !shared {
		return Of(network, accountID, conversationID)
	}
	return digest.Sum(digest.CanonicalChat, []any{network, nil, conversationID})
}
