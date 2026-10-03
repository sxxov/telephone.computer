package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"time"
	"unicode/utf8"

	"telephone.computer/connector-runtime/localmatrix"
)

func (runtime *Runtime) ListPendingPaidChatTerminals(connectionID, generation, controlOrigin, actorID, installationID, afterBatchID string, limit int) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || runtime.network != "whatsapp" || connectionID != runtime.connectionID || generation != runtime.generation {
		return "", errors.New("local connector changed")
	}
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		return "", errors.New("terminal storage unavailable")
	}
	defer txn.Rollback()
	items, err := runtime.store.ListPendingPaidChatTerminals(ctx, txn, controlOrigin, actorID, installationID, afterBatchID, limit)
	if err != nil {
		return "", errors.New("terminal listing unavailable")
	}
	encoded, err := json.Marshal(items)
	if err != nil || len(encoded) > 40*1024 || ctx.Err() != nil {
		return "", errors.New("terminal listing exceeds bound")
	}
	if err = txn.Commit(); err != nil || ctx.Err() != nil {
		return "", errors.New("terminal listing unavailable")
	}
	return string(encoded), nil
}

func (runtime *Runtime) RecordPaidChatTerminal(connectionID, generation, controlOrigin, actorID, installationID, encodedLookup, encodedTerminal string) error {
	if len(encodedLookup) > 4096 || len(encodedTerminal) > 4096 || !utf8.ValidString(encodedLookup) || !utf8.ValidString(encodedTerminal) {
		return errors.New("invalid terminal encoding")
	}
	var lookup localmatrix.PaidChatTerminalLookup
	decoder := json.NewDecoder(strings.NewReader(encodedLookup))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&lookup) != nil || decoder.Decode(new(any)) != io.EOF || lookup.Validate() != nil || lookup.LocalConnectionID != connectionID {
		return errors.New("invalid terminal lookup")
	}
	var terminal localmatrix.PaidChatTerminal
	decoder = json.NewDecoder(strings.NewReader(encodedTerminal))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&terminal) != nil || decoder.Decode(new(any)) != io.EOF || terminal.Validate() != nil {
		return errors.New("invalid terminal result")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || runtime.network != "whatsapp" || connectionID != runtime.connectionID || generation != runtime.generation {
		return errors.New("local connector changed")
	}
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		return errors.New("terminal storage unavailable")
	}
	defer txn.Rollback()
	if _, err = runtime.store.RecordPaidChatTerminal(ctx, txn, controlOrigin, actorID, installationID, lookup, terminal); err != nil {
		return errors.New("terminal result does not match saved batch")
	}
	if ctx.Err() != nil {
		return errors.New("terminal recording expired")
	}
	if err = txn.Commit(); err != nil || ctx.Err() != nil {
		return errors.New("terminal recording unavailable")
	}
	return nil
}
