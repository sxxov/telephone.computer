package bridge

import (
	"testing"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
)

// awkward is a network id with what ids are made of: separators, slashes, spaces, colons and an emoji.
const awkward = "3EB0.A/B+C=:d e👍"

func TestEachIDThisSideMintsNamesWhatItWasMintedFor(t *testing.T) {
	t.Parallel()
	c := &Connector{}
	for name, check := range map[string]func() bool{
		"a chat's room": func() bool {
			chat, ok := chatOf(roomID(42))
			return ok && chat == 42
		},
		"a shared portal's room": func() bool {
			key, ok := portalOf(portalRoomID(networkid.PortalKey{ID: awkward}))
			return ok && key == networkid.PortalKey{ID: awkward}
		},
		"a login's own portal's room": func() bool {
			want := networkid.PortalKey{ID: awkward, Receiver: awkward}
			key, ok := portalOf(c.GenerateDeterministicRoomID(want))
			return ok && key == want
		},
		"a part's event": func() bool {
			ref, ok := eventOf(c.GenerateDeterministicEventID(roomID(7), networkid.PortalKey{}, awkward, awkward))
			return ok && ref == eventRef{kind: partEvent, chat: 7, message: awkward, part: awkward}
		},
		"a part with no part id": func() bool {
			ref, ok := eventOf(partEventID(7, awkward, ""))
			return ok && ref == eventRef{kind: partEvent, chat: 7, message: awkward}
		},
		"a reaction's event": func() bool {
			ref, ok := eventOf(reactionEventID(7, awkward, "", awkward, awkward))
			return ok && ref == eventRef{kind: reactionEvent, chat: 7, message: awkward, sender: awkward,
				emoji: awkward}
		},
		"a ghost": func() bool {
			user, ok := c.ParseGhostMXID(c.FormatGhostMXID(awkward))
			return ok && user == awkward
		},
		"the network's media": func() bool {
			uri, err := c.GenerateContentURI(t.Context(), networkid.MediaID(awkward))
			if err != nil {
				return false
			}
			media, err := c.ParseContentURI(t.Context(), uri)
			return err == nil && string(media) == awkward
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if !check() {
				t.Error("the id does not read back as what it was minted for")
			}
		})
	}
}

func TestAnIDThisSideNeverMintedNamesNothing(t *testing.T) {
	t.Parallel()
	c := &Connector{}
	for name, ours := range map[string]func() bool{
		"another server's room": func() bool { _, ok := chatOf("!42:example.org"); return ok },
		"a room of no chat": func() bool {
			_, ok := chatOf(portalRoomID(networkid.PortalKey{ID: "x"}))
			return ok
		},
		"another server's event":      func() bool { _, ok := eventOf("$abc:example.org"); return ok },
		"an event no row is keyed by": func() bool { _, ok := eventOf(otherEventID()); return ok },
		"a truncated part's event": func() bool {
			_, ok := eventOf(partEventID(7, awkward, awkward)[:10])
			return ok
		},
		"the user":       func() bool { _, ok := c.ParseGhostMXID(UserID); return ok },
		"the bridge bot": func() bool { _, ok := c.ParseGhostMXID(botID); return ok },
		"another server's ghost": func() bool {
			_, ok := c.ParseGhostMXID(id.NewUserID("ghost_a", "example.org"))
			return ok
		},
		"another server's media": func() bool {
			_, err := c.ParseContentURI(t.Context(), "mxc://example.org/x")
			return err == nil
		},
		"a portal of no portal id": func() bool { _, ok := portalOf(portalRoomID(networkid.PortalKey{})); return ok },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if ours() {
				t.Error("an id this side never minted was read as one it did")
			}
		})
	}
}
