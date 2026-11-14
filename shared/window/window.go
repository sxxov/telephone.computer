// Package window is what the core's planner and the server's pipeline agree on about a memory window: its key, its
// bounds and how its text is measured against them. Its kinds are the server API's (api.v1.WindowKind). The planner
// cuts windows within the bounds, and the server admits only windows within them.
package window

import (
	"time"
	"unicode/utf8"

	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Source names one message part, at one revision, that a window carries.
type Source struct {
	MessageID string
	// PartID is empty for a message of one part.
	PartID string
	// Revision is empty for the message as first sent.
	Revision string
}

// Sources is what a window of messages carries, in window order: each part of each message, at the message's revision.
// carried reads what one message carries, however its side holds it: Uploaded for the apiv1.WindowMessage the device
// sends, the server's handler type through its own. The device keys a window by the Sources of the messages it uploads,
// and the server by those of the messages it receives, so both key it alike.
func Sources[M any](messages []M, carried func(M) (id, revision string, parts []string)) []Source {
	var sources []Source
	for _, message := range messages {
		id, revision, parts := carried(message)
		for _, part := range parts {
			sources = append(sources, Source{MessageID: id, PartID: part, Revision: revision})
		}
	}
	return sources
}

// Uploaded is what a message the device uploads carries, for Sources: its id, its revision and its parts' ids, in
// order.
func Uploaded(message *apiv1.WindowMessage) (id, revision string, parts []string) {
	for _, part := range message.GetParts() {
		parts = append(parts, part.GetId())
	}
	return message.GetId(), message.GetRevision(), parts
}

// Key is the window_key: the digest of the chat key, the kind by its stored name (api.v1.WindowKind's, as Value
// returns it) and each source's message, part and revision, in window order. It holds no content and nothing one device alone knows,
// so a window keeps its key when it is planned again after a restart, the server single-flights and acknowledges
// uploads by it, and a later edit of a message is a new window. A kind with no stored name, WINDOW_KIND_UNSPECIFIED,
// is a programming error, and Key panics: the schema's rules refuse it in a request.
func Key(chatKey string, kind apiv1.WindowKind, sources []Source) string {
	name, err := kind.Value()
	if err != nil {
		panic(err)
	}
	ids := make([]any, len(sources))
	for index, source := range sources {
		ids[index] = []string{source.MessageID, source.PartID, source.Revision}
	}
	return digest.Sum(digest.WindowKey, []any{chatKey, name, ids})
}

// Tokens is how many tokens text counts against TokensMax: one for every four ASCII bytes, rounded up, and one for
// every other character. English and Malay run near four characters a token and Chinese near one, so the count is
// close for both and high for accented Latin, which tokenizers split at about two characters a token. It reads no
// model's tokenizer, so the planner and the server's admission count alike, and an estimate from above never makes a
// window the server must split.
func Tokens(text string) int {
	ascii, other := 0, 0
	for _, char := range text {
		if char < utf8.RuneSelf {
			ascii++
		} else {
			other++
		}
	}
	return (ascii+3)/4 + other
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

// TextMax bounds one part's text, in characters (code points): WhatsApp's own longest message. The core shortens a
// longer text, which another network may send, to it.
const TextMax = 65_536

// NameMax bounds the name a window gives a participant, in characters (code points). WhatsApp's own profile names hold
// 25, and the names it shows for contacts come from the phone's address book, which sets no limit; this holds any real
// name, and the core shortens a longer one to it.
const NameMax = 256

// WaitMax bounds how long an upload may wait for its window's processing (wait_ms): the longest the server holds the
// call open before it answers.
const WaitMax = 30 * time.Second

// ContextMessages is how many messages before a target the model reads with it, the former classifier's eight: a
// window's or a suggestion target's context bundle carries at most this many, and the server's prompts are sized for
// them. Every quoted target travels too, outside this count.
const ContextMessages = 8
