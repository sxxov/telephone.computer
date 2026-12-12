package chat

import (
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/store"
)

// A read names a chat the phone holds and a row of that chat: a chat key that names no chat, a row key that names no
// message, and another chat's row fail before anything is read. With no Matrix side, a read that would go fails as the
// Matrix side's read does.
func TestAReadNamesAChatAndARowOfIt(t *testing.T) {
	t.Parallel()
	c, s := openService(t, app.Host{}, nil)
	rows := seedSendable(t, s)
	for name, tc := range map[string]struct {
		chat, message string
		want          error
	}{
		"a row of the chat":              {chat: rows.chat, message: rows.held, want: errNotStarted},
		"a send the network has not got": {chat: rows.chat, message: rows.pending, want: errNotStarted},
		"a chat key that names no chat":  {chat: "nowhere", message: rows.held, want: store.ErrNoChat},
		"a row key that names nothing":   {chat: rows.chat, message: "999", want: store.ErrNoMessage},
		"another chat's row":             {chat: rows.chat, message: rows.other, want: store.ErrNoMessage},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := c.MarkRead(t.Context(), &corev1.MarkReadRequest{ChatKey: tc.chat, MessageKey: tc.message})
			if !errors.Is(err, tc.want) || got != nil {
				t.Errorf("MarkRead = %v, %v; want %v", got, err, tc.want)
			}
		})
	}
}
