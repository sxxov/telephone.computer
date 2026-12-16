package player

import (
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
)

// Typing is a chat state a companion sent, as the player took it: the chat it went to, and whether it says the user is
// composing (a text, or a voice note when Audio is set) rather than paused.
type Typing struct {
	Chat      types.JID
	Composing bool
	Audio     bool
}

// ListTypings is each chat state a companion sent since the last call, in the order the player took them.
func (s *Server) ListTypings() []Typing {
	s.mu.Lock()
	defer s.mu.Unlock()
	typings := s.typings
	s.typings = nil
	return typings
}

// recordTyping keeps node, a "chatstate" a companion sent. It answers nothing: WhatsApp's server relays a chat state to
// the chat's other members, and no client waits on that.
func (s *Server) recordTyping(node *waBinary.Node) error {
	attrs := node.AttrGetter()
	typing := Typing{Chat: attrs.JID("to")}
	if err := attrs.Error(); err != nil {
		return err
	}
	for _, state := range node.GetChildren() {
		typing.Composing = state.Tag == string(types.ChatPresenceComposing)
		typing.Audio = state.AttrGetter().String("media") == string(types.ChatPresenceMediaAudio)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.typings = append(s.typings, typing)
	return nil
}
