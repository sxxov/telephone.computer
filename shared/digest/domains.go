package digest

// Domain names one kind of identity and its version, so two kinds never share a digest and a new version of a kind is
// a new domain. Every domain is a constant here, once, declared in the commit that first hashes it: a second hash of
// the same identity cannot be written under a name of its own, and a test fails two constants with one value. The
// core and the server pass these constants to Sum and nothing else (tools/lint/reimpl).
type Domain string

const (
	// ChatKey names a chat as one linked account sees it (canon.FormatChatKey).
	ChatKey Domain = "chat_key.v1"
	// CanonicalChat names the conversation every participant shares (canon.FormatCanonicalID).
	CanonicalChat Domain = "canonical_chat.v1"
	// AccountKey names one linked account: an account on a network (canon.FormatAccountKey).
	AccountKey Domain = "account_key.v1"
	// WindowKey names one window of messages (window.DeriveKey).
	WindowKey Domain = "window_key.v1"
	// RememberKey names one Remember this of one message at one revision (server/chats): its run, and the window_key of
	// the memories it makes, which no window's key equals.
	RememberKey Domain = "remember_key.v1"
	// Migration names one migration file's SQL, as shared/database records it once applied.
	Migration Domain = "migration.v1"
	// SignInNonce is what a device asks an identity provider to put in its ID token as the nonce: the digest of the
	// nonce the device made, which it sends to the server beside the token.
	SignInNonce Domain = "sign_in_nonce.v1"
	// ProviderSubject is the account an identity provider's token names (its sub), as control.db keeps it.
	ProviderSubject Domain = "provider_subject.v1"
	// Session is a session token, as control.db keeps it.
	Session Domain = "session.v1"
	// PushSecret is the secret in a device's web push endpoint, as control.db keeps it.
	PushSecret Domain = "push_secret.v1"
	// PushToken is a device's gateway and its token there, as core.sqlite keeps the one each linked account's endpoint
	// was given for, so the core registers an account again only when the token changes and the token stays off disk.
	PushToken Domain = "push_token.v1"
	// Email is an email address in lower case, as control.db matches an invite to the address its invitee signed in
	// with. It is personal data: an unkeyed SHA-256, which hashing candidate addresses reverses.
	Email Domain = "email.v1"
	// InviteLink is the token in a Space's invite link, as control.db keeps it.
	InviteLink Domain = "invite_link.v1"
	// PromptRevision names one prompt file's bytes (server/llm): evals, extraction results and the suggestion cache's
	// keys cite it.
	PromptRevision Domain = "prompt_revision.v1"
	// SenderRef names one sender of one chat (server/ingest), so a tenant file stores a memory's speaker and subject
	// by it, not by the network's sender id; v1 stored the same digests. It is personal data: an unkeyed SHA-256 of the
	// chat key and the sender id, which hashing candidate phone numbers reverses. Never log it or send it to Sentry
	// (NF-12).
	SenderRef Domain = "sender_ref.v1"
	// ReviewedText is a reviewed file's exact bytes when they are UTF-8, a recording's or a golden's, as the stamp of
	// the person who reviewed it holds them (core/replay): a stamp passes only the bytes reviewed. Its value keeps the
	// name it had when only recordings were stamped, so no stamp changes.
	ReviewedText Domain = "reviewed_recording.v1"
	// ReviewedBytes is a reviewed file's exact bytes, in hex, as its stamp holds them when the file is not UTF-8, such as
	// a database (core/replay): Sum reads a string's invalid UTF-8 as U+FFFD, and hex reads every byte.
	ReviewedBytes Domain = "reviewed_bytes.v1"
	// StateAnswer names one answer of GetState's by its deterministic protobuf encoding, in hex (server/state): its
	// ETag.
	StateAnswer Domain = "state_answer.v1"
	// IndexText is what shared/tokenizer's IndexText writes for a fixed corpus (core/store's indexCorpus): the latest
	// migration that makes core.sqlite's search index names it, so a change to what IndexText writes makes the index
	// anew.
	IndexText Domain = "index_text.v1"
	// IndexTokens is the tokens SQLite's FTS5 makes, with tokenizer.Tokenizer, of what IndexText writes for the same
	// corpus: the latest migration that makes the search index names it too, so a SQLite that tokenizes otherwise, as
	// a go-sqlite3 bump could bring, makes the index anew.
	IndexTokens Domain = "index_tokens.v1"
	// TakenFile is the name a send's staged file goes under once the send takes it (core/bridge's takeStaged): the
	// digest of the send's command id, which a network may write in any characters.
	TakenFile Domain = "taken_file.v1"
	// AskWords is what a member asked of a reply in their own words (server/ingest's HashAsk), as an Ask's single-flight
	// joins a retry by it, in memory alone. It is content: an unkeyed SHA-256, which hashing likely words ("yes")
	// reverses, so it never reaches a log, an error, a metric or a disk.
	AskWords Domain = "ask_words.v1"
	// StoredValue is a text or bytes a phone stored, as an upgrade fixture's golden shows it (core/flows/upgrade), so
	// the golden says whether the value read back unchanged without repeating it. An unkeyed SHA-256 of a short value
	// is reversed by guessing, so it hides nothing: it may sit only in an upgrade fixture's goldens, beside the stamped
	// databases holding the values, made only from stamped recordings, and never on a real account's value, at run
	// time, or in a log, an error or a metric (proposal 0057).
	StoredValue Domain = "stored_value.v1"
)
