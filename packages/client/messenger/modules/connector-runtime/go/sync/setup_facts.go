package sync

import (
	"context"
	"fmt"
)

// The facts the reconciler derives from what the service already knows: the
// session and the API's answers (signed in), the connector's logins (chat app
// linked), the connector's tables (history received) and the lanes (sync
// running). None calls the API.

func (s *Service) factSignedIn(ctx context.Context, p *setupPass) error {
	unauthenticated, _, _ := s.setup.gate.snapshot()
	switch {
	case unauthenticated:
		return s.record(ctx, p, FactSignedIn, factResult{State: StateNeedsUser, Code: codeSessionEnded})
	case s.cfg.Session == "":
		return s.record(ctx, p, FactSignedIn, factResult{State: StateNeedsUser, Code: codeNoSession})
	}
	return s.record(ctx, p, FactSignedIn, factResult{State: StateDone})
}

// linked reports whether a chat app account is linked on this connection.
func (s *Service) linked(ctx context.Context) (bool, error) {
	if s.cfg.Linked != nil {
		return s.cfg.Linked(ctx)
	}
	var found bool
	err := s.cfg.Readers.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM local_chat WHERE network = ?)`,
		s.cfg.Network).Scan(&found)
	if err != nil {
		return false, fmt.Errorf("read local chats: %w", err)
	}
	return found, nil
}

func (s *Service) factLinked(ctx context.Context, p *setupPass) error {
	linked, err := s.linked(ctx)
	if err != nil {
		return err
	}
	if !linked {
		return s.record(ctx, p, FactChatAppLinked, factResult{State: StateNeedsUser, Code: codeLinkChatApp})
	}
	return s.record(ctx, p, FactChatAppLinked, factResult{State: StateDone})
}

// SourceHistory is what the source's own history tables hold: the history
// sync notifications still queued, the conversations received, and the
// conversations not yet made into chats. Progress is the furthest the source
// said the history had come, in percent, and Unavailable the chunks of it the
// source no longer had when they were asked for.
type SourceHistory struct {
	Queued, Received, Unbridged, Progress, Unavailable int64
}

// historyPhase is the phase the history fact is in, from the source's tables
// (src, with hasSource false when the source keeps none) and the local
// database's chat count.
func historyPhase(hasSource bool, src SourceHistory, chats int64) (code string, done bool) {
	if !hasSource {
		// No history tables (Messenger, Instagram): the chats arriving are the history.
		if chats == 0 {
			return HistoryReceiving, false
		}
		return "", true
	}
	switch {
	case src.Queued > 0:
		return HistoryReceiving, false
	case src.Received == 0:
		if chats > 0 {
			return "", true
		}
		if src.Unavailable > 0 {
			// A chunk was lost and nothing else has come: the phone was asked to send it again.
			return HistoryChunkUnavailable, false
		}
		return HistoryWaitingForPhone, false
	case src.Unbridged > 0:
		if src.Unbridged < src.Received || chats > 0 {
			return HistoryCreatingChats, false
		}
		// Every conversation is stored, none made a chat yet: the connector makes
		// them a few seconds after a chunk is stored.
		return HistoryReceiving, false
	}
	if src.Progress > 0 && src.Progress < 100 {
		// Every chunk so far is stored and made into chats, but WhatsApp said the
		// history had not all come: another chunk is on its way, or lost and asked
		// for again.
		return HistoryReceiving, false
	}
	return "", true
}

// localCounts counts the chats and the messages the local database holds.
func (s *Service) localCounts(ctx context.Context) (chats, messages int64, err error) {
	err = s.cfg.Readers.QueryRowContext(ctx, `SELECT
		(SELECT count(*) FROM local_chat WHERE network = ?1),
		(SELECT count(*) FROM local_event WHERE network = ?1)`, s.cfg.Network).Scan(&chats, &messages)
	if err != nil {
		return 0, 0, fmt.Errorf("count local chats and messages: %w", err)
	}
	return chats, messages, nil
}

// factHistory reports how the history the chat app sends is arriving. Once
// done it stays done, with the counts it finished at, until the chat app is
// unlinked: later messages are live sync, not history.
func (s *Service) factHistory(ctx context.Context, p *setupPass) error {
	linked, err := s.linked(ctx)
	if err != nil {
		return err
	}
	if !linked {
		return s.record(ctx, p, FactHistoryReceived, factResult{State: StateWorking, Code: codeNotLinked})
	}
	if prev, found := p.rows[FactHistoryReceived]; found && prev.State == StateDone {
		return nil
	}
	chats, messages, err := s.localCounts(ctx)
	if err != nil {
		return err
	}
	var src SourceHistory
	if s.cfg.SourceHistory != nil {
		if src, err = s.cfg.SourceHistory(ctx); err != nil {
			return err
		}
	}
	counts := []Count{{Name: "chats", Value: chats}, {Name: "messages", Value: messages}}
	if s.cfg.SourceHistory != nil {
		counts = append([]Count{{Name: "conversations", Value: src.Received}, {Name: "progress", Value: src.Progress},
			{Name: "unavailable", Value: src.Unavailable}}, counts...)
	}
	code, done := historyPhase(s.cfg.SourceHistory != nil, src, chats)
	if done {
		return s.record(ctx, p, FactHistoryReceived, factResult{State: StateDone, Counts: counts})
	}
	return s.record(ctx, p, FactHistoryReceived, factResult{State: StateWorking, Code: code, Counts: counts})
}

// factSync says whether the lanes take work. The reason they do not is
// another fact's, shown there; this one only says the lanes wait.
func (s *Service) factSync(ctx context.Context, p *setupPass) error {
	unauthenticated, upgrade, device := s.setup.gate.snapshot()
	switch {
	case upgrade:
		return s.record(ctx, p, FactSyncRunning, factResult{State: StateNeedsUser, Code: codeUpdateApp})
	case unauthenticated:
		return s.record(ctx, p, FactSyncRunning, factResult{State: StateWorking, Code: codeWaitingForSignIn})
	case device:
		return s.record(ctx, p, FactSyncRunning, factResult{State: StateWorking, Code: codeWaitingForDevice})
	}
	return s.record(ctx, p, FactSyncRunning, factResult{State: StateDone})
}
