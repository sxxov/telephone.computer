package bridge

import (
	"context"
	"slices"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/id"
)

// MarkTyping keeps contact text typing for the duration the network gave bridgev2. A new activity such as recording
// a voice note replaces the contact's text typing.
func (i *intent) MarkTyping(_ context.Context, room id.RoomID, kind bridgev2.TypingType, timeout time.Duration) error {
	chat, chatOK := parseChatRoomID(room)
	sender, senderOK := parseGhostID(i.mxid)
	if kind != bridgev2.TypingTypeText {
		timeout = 0
	}
	if chatOK && senderOK {
		i.c.typing.mark(chat, string(sender), timeout)
	}
	return nil
}

// ReadTyping returns the active sender IDs in the order they started, and a channel closed when typing changes.
func (c *Connector) ReadTyping(chat int64) ([]string, <-chan struct{}) {
	return c.typing.read(chat)
}

type typist struct {
	sender string
	timer  *time.Timer
}

type typing struct {
	mu      sync.Mutex
	chats   map[int64][]*typist
	changed chan struct{}
}

func newTyping() typing {
	return typing{chats: make(map[int64][]*typist), changed: make(chan struct{})}
}

// read takes the senders and wake channel under one lock so the chat can wake for changes after its read.
func (s *typing) read(chat int64) ([]string, <-chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	typists := s.chats[chat]
	senders := make([]string, len(typists))
	for i, typist := range typists {
		senders[i] = typist.sender
	}
	return senders, s.changed
}

func (s *typing) mark(chat int64, sender string, timeout time.Duration) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.chats == nil {
		return
	}
	typists := s.chats[chat]
	index := slices.IndexFunc(typists, func(t *typist) bool { return t.sender == sender })
	if timeout <= 0 {
		if index >= 0 {
			typists[index].timer.Stop()
			s.remove(chat, index)
		}
		return
	}
	// A refreshed timer has a new entry so an expiry already running can only remove its own entry.
	active := &typist{sender: sender}
	active.timer = time.AfterFunc(timeout, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if index := slices.Index(s.chats[chat], active); index >= 0 {
			s.remove(chat, index)
		}
	})
	if index >= 0 {
		typists[index].timer.Stop()
		typists[index] = active
		return
	}
	s.chats[chat] = append(typists, active)
	s.notify()
}

func (s *typing) remove(chat int64, index int) {
	typists := s.chats[chat]
	if len(typists) == 1 {
		delete(s.chats, chat)
	} else {
		s.chats[chat] = slices.Delete(typists, index, index+1)
	}
	s.notify()
}

func (s *typing) clear(chat int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if typists := s.chats[chat]; len(typists) > 0 {
		for _, typist := range typists {
			typist.timer.Stop()
		}
		delete(s.chats, chat)
		s.notify()
	}
}

func (s *typing) stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, typists := range s.chats {
		for _, typist := range typists {
			typist.timer.Stop()
		}
	}
	s.chats = nil
	s.notify()
}

func (s *typing) notify() {
	close(s.changed)
	s.changed = make(chan struct{})
}
