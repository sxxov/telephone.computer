package replay

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/core/replay/replaytest"
	"telephone.computer/shared/goldentest"
)

// A seed case replays through whatsmeow's event-handler interface into a stub sink, the Matrix side's stand-in, the same way
// every time. What the sink saw is the golden: output made from a recording, so it carries the Approver's stamp for its
// exact bytes, like the recording (go run ./core/replay/cmd/review -approve after -update), which
// TestEveryCommittedRecordingIsReviewed holds every golden under testdata/<network>/ to.
func TestASeedCaseReplaysIntoASinkTheSameEveryTime(t *testing.T) {
	t.Parallel()
	_, entries, err := readCase(replaytest.Path(replaytest.Root(t), whatsApp, "phone-sends"))
	if err != nil {
		t.Fatal(err)
	}
	first, err := played(entries)
	if err != nil {
		t.Fatal(err)
	}
	if again, err := played(entries); err != nil || again != first {
		t.Fatalf("a second replay of the case saw %q (%v), not %q", again, err, first)
	}
	goldentest.Check(t, "testdata/whatsapp/phone-sends.golden", []byte(first))
}

// played replays entries into a fresh sink, and returns what the sink saw.
func played(entries []Entry) (string, error) {
	seen := &sink{aliases: map[string]string{}}
	err := Play(seen.handle, entries)
	return seen.out.String(), err
}

// sink stands in for the Matrix side: one line per event it is handed, with the shape a product row takes from it.
// Accounts are aliases in order of appearance and text is its length in runes, so the golden holds no content, id,
// number, name or time: only structure (devices, servers, receipt and media types, counts).
type sink struct {
	out     strings.Builder
	aliases map[string]string
}

func (s *sink) handle(evt any) bool {
	fmt.Fprintf(&s.out, "%T", evt)
	switch evt := evt.(type) {
	case *events.Message:
		info := evt.Info
		text := evt.Message.GetConversation() + evt.Message.GetExtendedTextMessage().GetText()
		fmt.Fprintf(&s.out, " chat=%s sender=%s from_me=%t group=%t type=%s media=%q text=%d", s.alias(info.Chat),
			s.alias(info.Sender), info.IsFromMe, info.IsGroup, info.Type, info.MediaType, utf8.RuneCountInString(text))
	case *events.Receipt:
		fmt.Fprintf(&s.out, " chat=%s sender=%s from_me=%t type=%q ids=%d", s.alias(evt.Chat), s.alias(evt.Sender),
			evt.IsFromMe, evt.Type, len(evt.MessageIDs))
	case *events.PushName:
		fmt.Fprintf(&s.out, " account=%s name=%d", s.alias(evt.JID), utf8.RuneCountInString(evt.NewPushName))
	case *events.OfflineSyncCompleted:
		fmt.Fprintf(&s.out, " count=%d", evt.Count)
	case *events.KeepAliveTimeout:
		fmt.Fprintf(&s.out, " errors=%d", evt.ErrorCount)
	}
	s.out.WriteString("\n")
	return true
}

// alias names an account by the order it first appeared in, keeping its server and device: a1@lid, a2:3@s.whatsapp.net.
func (s *sink) alias(jid types.JID) string {
	if jid.IsEmpty() {
		return "none"
	}
	name, ok := s.aliases[jid.User]
	if !ok {
		name = fmt.Sprintf("a%d", len(s.aliases)+1)
		s.aliases[jid.User] = name
	}
	if jid.Device != 0 {
		name += fmt.Sprintf(":%d", jid.Device)
	}
	return name + "@" + jid.Server
}
