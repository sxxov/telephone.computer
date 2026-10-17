package sync

import (
	"context"
	"errors"
	"fmt"
	"time"
)

// Parking: a chat no paid group funds is set aside until notEntitledRecheck
// (C46), so the service does not ask the API about it per message. A chat whose
// funding Space has no messages left this period is set aside the same way
// until the period ends (C134: the API's Retry-After), so the service does not
// ask per message about that either. The app's hint (Resume) ends every
// parking at once: it comes when a selection change on this phone settles
// (M3c) and when the change feed reports a group's chats, entitlement or usage
// changed elsewhere (C120, M7): a renewal, an upgrade, or work released or
// finished. The API still decides: a chat still unfunded, or still without
// messages, parks again on its next answer.

// hintCount is how many hints the service has had; process reads it before
// asking the API, so park can tell whether a hint crossed the request.
func (s *Service) hintCount() uint64 {
	s.parking.Lock()
	defer s.parking.Unlock()
	return s.hints
}

// park sets a chat aside for wait. When a hint came after the API was asked
// (since is the count then), the answer may predate the change the hint
// announced, so the chat stays due and is asked again at once.
func (s *Service) park(ctx context.Context, chatKey string, now time.Time, since uint64, wait time.Duration, event string) error {
	s.parking.Lock()
	defer s.parking.Unlock()
	if s.hints != since {
		s.log(event, Fields{"chatKey": chatKey, "state": "asked_again"})
		return nil
	}
	recheck := now.Add(wait)
	err := errors.Join(s.chats.setEligibleAfter(ctx, chatKey, recheck), s.queue.postponeChat(ctx, chatKey, recheck))
	s.log(event, Fields{"chatKey": chatKey, "state": "parked"})
	return err
}

// quotaRecheck is how long a chat waits after the API refused it for want of
// messages: the API's Retry-After (the period's end), kept within quotaRecheckMin
// and quotaRecheckMax.
func quotaRecheck(retryAfter time.Duration) time.Duration {
	return min(max(retryAfter, quotaRecheckMin), quotaRecheckMax)
}

// unpark counts a hint and ends every parking; the chats are planned again,
// since observations that arrived while one was parked were not.
func (s *Service) unpark(ctx context.Context) (int, error) {
	s.parking.Lock()
	defer s.parking.Unlock()
	s.hints++
	keys, err := s.chats.unpark(ctx, s.clock.Now())
	for _, key := range keys {
		s.markDirty(key, time.Time{})
	}
	if len(keys) > 0 {
		s.log("sync.unparked", Fields{"count": len(keys)})
	}
	return len(keys), err
}

// unpark ends the parking of every chat parked at now in one transaction:
// the items the parking postponed come due now. It returns those chats.
func (c chats) unpark(ctx context.Context, now time.Time) ([]string, error) {
	txn, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("begin unparking: %w", err)
	}
	defer txn.Rollback()
	_, err = txn.ExecContext(ctx, `UPDATE sync_queue SET next_attempt_at = ?1
		WHERE state = 'queued' AND next_attempt_at > ?1 AND next_attempt_at <= (SELECT eligible_after
			FROM sync_chat WHERE sync_chat.chat_key = sync_queue.chat_key)`, millis(now))
	if err != nil {
		return nil, fmt.Errorf("bring parked items forward: %w", err)
	}
	rows, err := txn.QueryContext(ctx, `UPDATE sync_chat SET eligible_after = 0 WHERE eligible_after > ?
		RETURNING chat_key`, millis(now))
	if err != nil {
		return nil, fmt.Errorf("unpark chats: %w", err)
	}
	keys := []string{}
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, errors.Join(fmt.Errorf("scan unparked chat: %w", err), rows.Close())
		}
		keys = append(keys, key)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("unpark chats: %w", err)
	}
	if err := txn.Commit(); err != nil {
		return nil, fmt.Errorf("commit unparking: %w", err)
	}
	return keys, nil
}
