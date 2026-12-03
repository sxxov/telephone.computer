// Package canon names chats the same way on the phone and on the server. Its inputs are bridgev2's identities: the
// network's id, bridgev2's id of the account and the portal's id. It names the linked accounts the chats belong to too
// (AccountKey), as the core API does.
//
// Account keys, chat keys and canonical ids are personal data. They are SHA-256 hashes of account and conversation ids with no
// secret key, so anyone who knows an account id can reverse one by hashing candidate phone numbers. They identify the
// people a user chats with: never log them or send them to Sentry (NF-12). Window keys digest them too, with message
// ids that can count up or encode a time, so they are identifiers alike.
package canon

import "telephone.computer/shared/digest"

// FormatChatKey formats the chat key: one chat as one linked account sees it, so the same WhatsApp group has a different key on each
// member's account. It is the digest of [network, accountID, null, conversationID]. The null is a realm no network
// ever filled; it stays so that keys keep the values both former implementations agreed on.
func FormatChatKey(network, accountID, conversationID string) string {
	return digest.Sum(digest.ChatKey, []any{network, accountID, nil, conversationID})
}

// FormatAccountKey formats the account key: one account on one network, as the core API's account_key names it in the
// inbox's rows, Unlink and ObserveSyncStatus. It is the digest of [network, accountID] under a domain of its own, so it
// is never a chat key. Like a chat key it stays the same through a relink, and a key an app still holds never names
// another account. It is computed, never stored: the core finds an account by the key of each of its account rows.
func FormatAccountKey(network, accountID string) string {
	return digest.Sum(digest.AccountKey, []any{network, accountID})
}

// FormatCanonicalID formats the conversation every participant shares, so members of one group on different accounts share its
// suggestion targets and doorbells. Whether a conversation is shared is the network connector's call, which bridgev2
// carries in the portal's key: shared is PortalKey.Receiver == "". The core reads it from its chat row, where the
// Matrix side writes it as it makes the chat's room, and never takes it from a client. A shared portal's id names the
// conversation itself, the same for every member's account (a WhatsApp group's or Channel's JID, a Messenger group's
// thread id), so it is named by its network and portal id. A portal with a receiver is one account's view of a
// conversation, such as a direct chat, whose id is the other party and differs on each side, so it is its own chat key.
// Connectors give every portal a receiver when the bridge's split_portals is set, which would share nothing.
func FormatCanonicalID(network, accountID, conversationID string, shared bool) string {
	if !shared {
		return FormatChatKey(network, accountID, conversationID)
	}
	return digest.Sum(digest.CanonicalChat, []any{network, nil, conversationID})
}
