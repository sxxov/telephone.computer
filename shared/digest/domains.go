package digest

// Domain names one kind of identity and its version, so two kinds never share a digest and a new version of a kind is
// a new domain. Every domain is a constant here, once, declared in the commit that first hashes it: a second hash of
// the same identity cannot be written under a name of its own, and a test fails two constants with one value. The
// core and the server pass these constants to Sum and nothing else (tools/audit/reimpl).
type Domain string

const (
	// ChatKey names a chat as one linked account sees it (chatkey.Of).
	ChatKey Domain = "chat_key.v1"
	// CanonicalChat names the conversation every participant shares (chatkey.CanonicalID).
	CanonicalChat Domain = "canonical_chat.v1"
	// WindowKey names one window of messages (window.Key).
	WindowKey Domain = "window_key.v1"
	// Migration names one migration file's SQL, as shared/migrate records it once applied.
	Migration Domain = "migration.v1"
)
