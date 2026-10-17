package sync

import (
	"context"
	"errors"
	"fmt"
)

// The chats fact: every chat the local database holds is registered with the
// API (`PUT /v2/chats`, a page of CHAT_REGISTRATION_MAX at a time), so a
// Space can select it and the upload lock finds it. A chat registers once,
// idempotently; registration says only which chat it is, never what it holds.

// errNoChatConfirmed: a page of chats was sent and the API confirmed none of
// them, so repeating the page would repeat the answer.
var errNoChatConfirmed = errors.New("the API confirmed none of the chats it was sent")

// registration counts the chats the local database holds that the API
// has confirmed, and the ones it has not.
func (c chats) registration(ctx context.Context, network string) (registered, pending int64, err error) {
	err = c.db.QueryRowContext(ctx, `SELECT
		(SELECT count(*) FROM sync_chat WHERE registered = 1),
		(SELECT count(*) FROM local_chat WHERE network = ?1 AND NOT EXISTS (
			SELECT 1 FROM sync_chat WHERE sync_chat.chat_key = local_chat.chat_key AND sync_chat.registered = 1))`,
		network).Scan(&registered, &pending)
	if err != nil {
		return 0, 0, fmt.Errorf("count chat registrations: %w", err)
	}
	return registered, pending, nil
}

// adoptLocal gives every local chat a sync_chat row, so the registration
// below sees it: the planner makes the row only when it plans a chat.
func (c chats) adoptLocal(ctx context.Context, network string) error {
	_, err := c.db.ExecContext(ctx, `INSERT OR IGNORE INTO sync_chat (chat_key, network, account_id, portal_id)
		SELECT chat_key, network, account_id, portal_id FROM local_chat WHERE network = ?`, network)
	if err != nil {
		return fmt.Errorf("record local chats for registration: %w", err)
	}
	return nil
}

// ensureChats registers every chat that is not, a page at a time.
func (s *Service) ensureChats(ctx context.Context) error {
	if err := s.chats.adoptLocal(ctx, s.cfg.Network); err != nil {
		return err
	}
	for {
		sent, err := s.register(ctx)
		if err != nil || sent == 0 {
			return err
		}
	}
}

// chatsFailure maps a failed registration to the fact's result, and says
// whether the API's answer stops the service.
func (s *Service) chatsFailure(err error, counts []Count) (factResult, string) {
	var stop errBlocked
	switch {
	case errors.As(err, &stop):
		if stop.kind == "device_registration_required" {
			return factResult{State: StateFailing, Code: codeRegistrationNeeded, Failed: true, Counts: counts}, stop.kind
		}
		return factResult{}, stop.kind
	case errors.Is(err, errUnsupported), errors.Is(err, errNoChatConfirmed):
		return factResult{State: StateFailing, Code: codeUnsupportedAnswer, Failed: true, Counts: counts}, ""
	}
	return factResult{State: StateFailing, Code: codeRequestFailed, Failed: true, Counts: counts}, ""
}

func registrationCounts(registered, pending int64) []Count {
	return []Count{{Name: "registered", Value: registered}, {Name: "pending", Value: pending}}
}

// factChats runs the registration when a chat is not registered, and
// otherwise costs a count.
func (s *Service) factChats(ctx context.Context, p *setupPass) error {
	registered, pending, err := s.chats.registration(ctx, s.cfg.Network)
	if err != nil {
		return err
	}
	counts := registrationCounts(registered, pending)
	if pending == 0 {
		return s.record(ctx, p, FactChatsRegistered, factResult{State: StateDone, Counts: counts})
	}
	unauthenticated, upgrade, _ := s.setup.gate.snapshot()
	row, found := p.rows[FactChatsRegistered]
	waiting := found && row.State == StateFailing && !p.hard && millis(p.now) < row.NextAttemptAt
	if unauthenticated || upgrade || waiting {
		if waiting {
			p.later(row.NextAttemptAt)
		}
		if found {
			return s.record(ctx, p, FactChatsRegistered, factResult{State: row.State, Code: row.Code, Counts: counts, Hold: true})
		}
		return nil
	}
	if !found || row.State != StateFailing {
		// Show the registration while it runs; a failing fact keeps its since.
		working := factResult{State: StateWorking, Code: codeRegisteringChats, Counts: counts}
		if err := s.record(ctx, p, FactChatsRegistered, working); err != nil {
			return err
		}
	}
	if err := s.ensureChats(ctx); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		result, kind := s.chatsFailure(err, counts)
		if kind != "" {
			s.answerSeen(kind)
		}
		if result.State == "" {
			return nil
		}
		s.log("sync.chats_failed", Fields{"code": result.Code})
		return s.record(ctx, p, FactChatsRegistered, result)
	}
	registered, pending, err = s.chats.registration(ctx, s.cfg.Network)
	if err != nil {
		return err
	}
	counts = registrationCounts(registered, pending)
	if pending > 0 {
		return s.record(ctx, p, FactChatsRegistered, factResult{State: StateWorking, Code: codeRegisteringChats, Counts: counts})
	}
	return s.record(ctx, p, FactChatsRegistered, factResult{State: StateDone, Counts: counts})
}
