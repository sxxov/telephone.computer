// Package notify shapes one push notification pass (plan064 M0): it waits
// until the woken source has delivered what it queued, then turns the newest
// unread incoming messages into per-chat notifications. Message text stays on
// the device: the batch goes only to the OS notification (C61) and is never
// logged.
package notify

import (
	"context"
	"strconv"
	"strings"
	"time"
	"unicode"

	"telephone.computer/connector-runtime/readmodel"
)

// Bounds of one pass. A pass shows the newest messages and reports that more
// were left out; the app's chat list holds the rest.
const (
	// MaxMessages is how many messages one pass reads: enough for a burst in
	// a few chats, small enough to read in one short transaction.
	MaxMessages = 24
	// MaxChats is how many chats one pass posts. Android bundles four or more
	// notifications of an app into a group; more than eight is noise.
	MaxChats = 8
	// MaxPerChat is how many lines one chat's notification keeps. Android's
	// messaging style shows about this many lines when expanded.
	MaxPerChat = 6
	// PreviewRunes bounds one line's preview; the notification shade
	// truncates near here anyway.
	PreviewRunes = 160
	// Quiet is how long the store must stay unchanged after the source caught
	// up before the pass reads: the bridge stores queued messages a moment
	// after the source hands them over.
	Quiet = 500 * time.Millisecond
)

// Clock is the time a pass waits by; tests inject one.
type Clock interface {
	After(d time.Duration) <-chan time.Time
}

type systemClock struct{}

func (systemClock) After(d time.Duration) <-chan time.Time { return time.After(d) }

// SystemClock is the device's own clock.
var SystemClock Clock = systemClock{}

// Settle waits until caughtUp closes and then quiet passes with no signal on
// changed, or until ctx ends. It reports whether the source caught up; a
// pass that times out still shows what arrived.
func Settle(ctx context.Context, clock Clock, quiet time.Duration, caughtUp <-chan struct{}, changed <-chan struct{}) bool {
	for caughtUp != nil {
		select {
		case <-ctx.Done():
			return false
		case <-caughtUp:
			caughtUp = nil
		case <-changed:
		}
	}
	settled := clock.After(quiet)
	for {
		select {
		case <-ctx.Done():
			return true
		case <-changed:
			settled = clock.After(quiet)
		case <-settled:
			return true
		}
	}
}

// Line is one message in a chat's notification. SentAtMs is its source time
// in Unix milliseconds, zero when unknown.
type Line struct {
	Sender   string `json:"sender"`
	Text     string `json:"text"`
	SentAtMs int64  `json:"sentAtMs"`
}

// Chat is one chat's notification, its lines oldest first.
type Chat struct {
	ChatKey string `json:"chatKey"`
	Title   string `json:"title"`
	Group   bool   `json:"group"`
	Lines   []Line `json:"lines"`
}

// Batch is one pass for the native notifier. Cursor is the next pass's
// `after`; More reports messages the bounds left out.
type Batch struct {
	Version  int    `json:"version"`
	Network  string `json:"network"`
	Cursor   string `json:"cursor"`
	CaughtUp bool   `json:"caughtUp"`
	More     bool   `json:"more"`
	Chats    []Chat `json:"chats"`
}

// Build groups a pass's messages (newest first) into chats ordered by their
// newest message, keeping each chat's newest MaxPerChat lines.
func Build(network string, page readmodel.Notifications, caughtUp bool) Batch {
	batch := Batch{Version: 1, Network: network, Cursor: strconv.FormatInt(page.Last, 10),
		CaughtUp: caughtUp, More: page.More, Chats: []Chat{}}
	index := map[string]int{}
	for _, message := range page.Messages {
		at, known := index[message.ChatKey]
		if !known {
			if len(batch.Chats) == MaxChats {
				batch.More = true
				continue
			}
			at = len(batch.Chats)
			index[message.ChatKey] = at
			batch.Chats = append(batch.Chats, Chat{ChatKey: message.ChatKey, Title: title(message), Group: message.Group})
		}
		chat := &batch.Chats[at]
		if len(chat.Lines) == MaxPerChat {
			batch.More = true
			continue
		}
		chat.Lines = append(chat.Lines, Line{Sender: sender(message), Text: Preview(message.Text, message.Media), SentAtMs: unixMillis(message.SentAt)})
	}
	for at := range batch.Chats {
		lines := batch.Chats[at].Lines
		for left, right := 0, len(lines)-1; left < right; left, right = left+1, right-1 {
			lines[left], lines[right] = lines[right], lines[left]
		}
	}
	return batch
}

func unixMillis(sentAt string) int64 {
	parsed, err := time.Parse(time.RFC3339Nano, sentAt)
	if err != nil {
		return 0
	}
	return parsed.UnixMilli()
}

func sender(message readmodel.Notification) string {
	if message.SenderName != nil {
		return *message.SenderName
	}
	return "Unknown sender"
}

func title(message readmodel.Notification) string {
	if message.ChatTitle != nil {
		return *message.ChatTitle
	}
	return sender(message)
}

// Preview is a message's notification line: its text on one line, cut at
// PreviewRunes, or "Attachment" for media without text.
func Preview(text string, media bool) string {
	line := strings.Join(strings.FieldsFunc(text, unicode.IsSpace), " ")
	if line == "" {
		if media {
			return "Attachment"
		}
		return "Message"
	}
	runes := []rune(line)
	if len(runes) <= PreviewRunes {
		return line
	}
	return strings.TrimRightFunc(string(runes[:PreviewRunes-1]), unicode.IsSpace) + "…"
}
