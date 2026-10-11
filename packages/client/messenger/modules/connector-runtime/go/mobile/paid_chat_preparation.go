package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

type preparationLink struct {
	Version      int    `json:"version"`
	Network      string `json:"network"`
	ConnectionID string `json:"connectionId"`
	Generation   string `json:"generation"`
	AccountID    string `json:"accountId"`
	LinkEpoch    string `json:"linkEpoch"`
}

type preparationWindow struct {
	WindowID        string `json:"windowId"`
	AfterSequence   string `json:"afterSequence"`
	ThroughSequence string `json:"throughSequence"`
	Count           int64  `json:"count"`
	IdentityDigest  string `json:"identityDigest"`
	Selected        int64  `json:"selected"`
	Deferred        int64  `json:"deferred"`
}

type preparationResult struct {
	Version        int                              `json:"version"`
	Kind           string                           `json:"kind"`
	ConnectionID   string                           `json:"connectionId"`
	Generation     string                           `json:"generation"`
	Scope          localmatrix.PaidPreparationScope `json:"scope"`
	ScopeID        string                           `json:"scopeId"`
	CursorSequence string                           `json:"cursorSequence"`
	Window         *preparationWindow               `json:"window,omitempty"`
	Continuation   *preparationContinuation         `json:"continuation,omitempty"`
}

type preparationContinuation struct {
	Kind               string  `json:"kind"`
	SubsetAfter        *string `json:"subsetAfter,omitempty"`
	Reason             string  `json:"reason,omitempty"`
	UnresolvedReceipts bool    `json:"unresolvedReceipts"`
}

func (runtime *Runtime) preparationCapture(connectionID, generation, accountID string) (whatsAppCapture, error) {
	if runtime.closed || runtime.network != "whatsapp" || runtime.whatsAppSource == nil || connectionID != runtime.connectionID || generation != runtime.generation {
		return whatsAppCapture{}, errors.New("stale or foreign preparation handle")
	}
	if accountID == "" || len(accountID) > 256 || !utf8.ValidString(accountID) || strings.ContainsRune(accountID, '\x00') {
		return whatsAppCapture{}, errors.New("invalid preparation account")
	}
	capture, err := runtime.whatsAppSource.capture(accountID)
	if err != nil {
		return whatsAppCapture{}, err
	}
	if runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(accountID)) != capture.login {
		return whatsAppCapture{}, errors.New("source capture no longer cached")
	}
	return capture, nil
}

func (runtime *Runtime) ReadWhatsAppPreparationLink(connectionID, generation, accountID string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	capture, err := runtime.preparationCapture(connectionID, generation, accountID)
	if err != nil {
		return "", err
	}
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		return "", errors.New("preparation storage unavailable")
	}
	defer txn.Rollback()
	epoch, err := runtime.store.ReadWhatsAppPreparationEpoch(ctx, txn, accountID)
	if err != nil {
		return "", err
	}
	runtime.whatsAppSource.mu.RLock()
	defer runtime.whatsAppSource.mu.RUnlock()
	if !runtime.whatsAppSource.current(capture) || ctx.Err() != nil {
		return "", errors.New("source preparation changed")
	}
	if err := txn.Commit(); err != nil {
		return "", errors.New("preparation snapshot failed")
	}
	if !runtime.whatsAppSource.current(capture) {
		return "", errors.New("source preparation changed")
	}
	encoded, err := json.Marshal(preparationLink{1, "whatsapp", connectionID, generation, accountID, epoch})
	return string(encoded), err
}

func decodePreparationScope(encoded string) (localmatrix.PaidPreparationScope, error) {
	var scope localmatrix.PaidPreparationScope
	if len(encoded) > 32*1024 || !utf8.ValidString(encoded) {
		return scope, errors.New("invalid preparation scope encoding")
	}
	decoder := json.NewDecoder(strings.NewReader(encoded))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&scope) != nil || decoder.Decode(new(any)) != io.EOF {
		return scope, errors.New("invalid preparation scope")
	}
	var presence map[string]json.RawMessage
	if json.Unmarshal([]byte(encoded), &presence) != nil {
		return scope, errors.New("invalid preparation scope")
	}
	for _, field := range []string{"version", "accessRevision", "ruleRevision", "assignmentEpoch"} {
		raw, ok := presence[field]
		if !ok || string(raw) == "null" {
			return scope, errors.New("missing preparation revision")
		}
	}
	if err := scope.Validate(); err != nil {
		return scope, err
	}
	return scope, nil
}

func (runtime *Runtime) PreparePaidChatWindow(connectionID, generation, encodedScope, expectedAfterSequence string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	scope, err := decodePreparationScope(encodedScope)
	if err != nil {
		return "", err
	}
	if scope.ConnectionID != connectionID {
		return "", errors.New("foreign preparation connection")
	}
	if expectedAfterSequence != "0" && !recentEventCursor.MatchString(expectedAfterSequence) {
		return "", errors.New("invalid preparation cursor")
	}
	expected, err := strconv.ParseInt(expectedAfterSequence, 10, 64)
	if err != nil || expected < 0 {
		return "", errors.New("invalid preparation cursor")
	}
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	capture, err := runtime.preparationCapture(connectionID, generation, scope.AccountID)
	if err != nil {
		return "", err
	}
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		return "", errors.New("preparation storage unavailable")
	}
	defer txn.Rollback()
	saved, err := runtime.store.PreparePaidChatWindow(ctx, txn, scope, expected)
	if err != nil {
		return "", err
	}
	runtime.whatsAppSource.mu.RLock()
	defer runtime.whatsAppSource.mu.RUnlock()
	if !runtime.whatsAppSource.current(capture) || ctx.Err() != nil {
		return "", errors.New("source preparation changed")
	}
	if err := txn.Commit(); err != nil {
		return "", errors.New("preparation commit failed")
	}
	if !runtime.whatsAppSource.current(capture) {
		return "", errors.New("source preparation changed")
	}
	result := preparationResult{
		Version: 1, Kind: saved.Kind, ConnectionID: connectionID, Generation: generation, Scope: scope,
		ScopeID: strconv.FormatInt(saved.ScopeID, 10), CursorSequence: strconv.FormatInt(saved.CursorSequence, 10),
	}
	if saved.Window != nil {
		window := saved.Window.Window
		result.Window = &preparationWindow{strconv.FormatInt(window.ID, 10), strconv.FormatInt(window.AfterSequence, 10), strconv.FormatInt(window.ThroughSequence, 10), window.MemberCount, window.IdentityDigest, saved.Window.Selected, saved.Window.Deferred}
		if saved.Continuation == nil {
			return "", errors.New("preparation continuation unavailable")
		}
		continuation := saved.Continuation
		result.Continuation = &preparationContinuation{Kind: continuation.Kind, Reason: continuation.Reason, UnresolvedReceipts: continuation.UnresolvedReceipts}
		if continuation.Kind != "complete" {
			after := strconv.FormatInt(continuation.SubsetAfter, 10)
			result.Continuation.SubsetAfter = &after
		}
	}
	encoded, err := json.Marshal(result)
	return string(encoded), err
}
