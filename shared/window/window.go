// Package window is what the core's planner and the server's pipeline agree on about a memory window: its kinds, its
// key and its bounds. The planner cuts windows within the bounds, and the server admits only windows within them.
package window

import "telephone.computer/shared/digest"

// Kind is why a window was cut.
type Kind string

const (
	// Live carries messages as they arrive.
	Live Kind = "live"
	// History carries the phone's import of older messages.
	History Kind = "history"
	// Edit carries a message's new revision, which is extracted again.
	Edit Kind = "edit"
)

// Source names one message part, at one revision, that a window carries.
type Source struct {
	MessageID string
	// PartID is empty for a message of one part.
	PartID string
	// Revision is empty for the message as first sent.
	Revision string
}

const keyDomain = "window_key.v1"

// Key is the window_key: the digest of the chat key, the kind and each source's message, part and revision, in
// window order. It holds no content and nothing one device alone knows, so a window keeps its key when it is planned
// again after a restart, the server single-flights and acknowledges uploads by it, and a later edit of a message is a
// new window.
func Key(chatKey string, kind Kind, sources []Source) string {
	ids := make([]any, len(sources))
	for index, source := range sources {
		ids[index] = []string{source.MessageID, source.PartID, source.Revision}
	}
	return digest.Sum(keyDomain, []any{chatKey, string(kind), ids})
}

// MessagesMax bounds one window's messages. The token budget alone would admit thousands of short messages ("ok", a
// sticker), and Chinese text runs near one token a character, so the count also bounds one upload, the processed rows
// one tenant transaction writes and the quota one window reserves.
const MessagesMax = 500

// TokensMax is one window's budget of message tokens: about 24,000 tokens of messages is one extraction call with
// room for the prompt, the context bundle and prior memories, so the server never splits a window and a busier day
// is cut into more windows.
const TokensMax = 24_000

// MediaBytesMax bounds the media one window carries. The server holds a window's media only in memory, never on disk,
// and admits windows against a RAM budget of this much per window in flight. 16 MiB is WhatsApp's own cap for a
// photo, so every photo fits; a larger attachment, a video or a document, is never uploaded, and media past the bound
// is cut into the next window.
const MediaBytesMax = 16 << 20

// ParticipantsMax bounds the participants and self ids one window names: WhatsApp's group member cap.
const ParticipantsMax = 1024

// ContextMessages is how many messages before a target the model reads with it, the former classifier's eight: a
// window's or a suggestion target's context bundle carries at most this many, and the server's prompts are sized for
// them. Every quoted target travels too, outside this count.
const ContextMessages = 8
