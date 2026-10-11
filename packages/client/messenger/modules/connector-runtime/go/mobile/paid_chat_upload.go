package mobile

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"telephone.computer/connector-runtime/localmatrix"
)

func decodePaidUploadTransport(encoded string) (localmatrix.PaidUploadTransport, error) {
	var transport localmatrix.PaidUploadTransport
	if len(encoded) > 16384 || !utf8.ValidString(encoded) {
		return transport, errors.New("invalid paid upload transport encoding")
	}
	decoder := json.NewDecoder(strings.NewReader(encoded))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&transport) != nil || decoder.Decode(new(any)) != io.EOF {
		return transport, errors.New("invalid paid upload transport")
	}
	var presence map[string]json.RawMessage
	if json.Unmarshal([]byte(encoded), &presence) != nil {
		return transport, errors.New("invalid paid upload transport")
	}
	for _, field := range []string{"version", "leaseGeneration", "workerFence"} {
		raw, ok := presence[field]
		if !ok || string(raw) == "null" {
			return transport, errors.New("missing paid upload transport revision")
		}
	}
	return transport, transport.Validate()
}

func verifyPaidUploadLogin(ctx context.Context, txn *sql.Tx, capture whatsAppCapture) error {
	var encoded sql.NullString
	err := txn.QueryRowContext(ctx, `SELECT CASE WHEN typeof(metadata)='text' AND length(CAST(metadata AS BLOB))<=16384 THEN metadata END
 FROM user_login WHERE bridge_id=? AND user_mxid=? AND id=?`, capture.bridgeID, capture.ownerID, capture.accountID).Scan(&encoded)
	var metadata waid.UserLoginMetadata
	if err != nil || !encoded.Valid || !utf8.ValidString(encoded.String) || json.Unmarshal([]byte(encoded.String), &metadata) != nil ||
		capture.deviceID == 0 || metadata.WADeviceID != capture.deviceID {
		return errors.New("paid upload login changed")
	}
	return nil
}

type paidUploadEnvelope struct {
	Version              int                              `json:"version"`
	Kind                 string                           `json:"kind"`
	ConnectionID         string                           `json:"connectionId"`
	Generation           string                           `json:"generation"`
	Scope                localmatrix.PaidPreparationScope `json:"scope"`
	ScopeID              string                           `json:"scopeId"`
	WindowID             string                           `json:"windowId"`
	WindowAfter          string                           `json:"windowAfter"`
	WindowThrough        string                           `json:"windowThrough"`
	WindowIdentityDigest string                           `json:"windowIdentityDigest"`
	SubsetAfter          string                           `json:"subsetAfter"`
	Pending              *int64                           `json:"pending,omitempty"`
	Deferred             *int64                           `json:"deferred,omitempty"`
	SubsetThrough        string                           `json:"subsetThrough,omitempty"`
	EncoderVersion       int                              `json:"encoderVersion,omitempty"`
	BatchID              string                           `json:"batchId,omitempty"`
	BodyJSON             string                           `json:"bodyJson,omitempty"`
	BodySHA256           string                           `json:"bodySha256,omitempty"`
	BodyBytes            int64                            `json:"bodyBytes,omitempty"`
	ObservationCount     int64                            `json:"observationCount,omitempty"`
	Reason               string                           `json:"reason,omitempty"`
}

type savedPaidUploadEnvelope struct {
	Version              int                                   `json:"version"`
	Kind                 string                                `json:"kind"`
	ConnectionID         string                                `json:"connectionId"`
	Generation           string                                `json:"generation"`
	BatchID              string                                `json:"batchId"`
	Reason               string                                `json:"reason,omitempty"`
	OriginalGeneration   string                                `json:"originalGeneration,omitempty"`
	OriginalTransport    *localmatrix.SavedPaidUploadTransport `json:"originalTransport,omitempty"`
	Scope                *localmatrix.PaidPreparationScope     `json:"scope,omitempty"`
	ScopeID              string                                `json:"scopeId,omitempty"`
	WindowID             string                                `json:"windowId,omitempty"`
	WindowAfter          string                                `json:"windowAfter,omitempty"`
	WindowThrough        string                                `json:"windowThrough,omitempty"`
	WindowIdentityDigest string                                `json:"windowIdentityDigest,omitempty"`
	SubsetAfter          string                                `json:"subsetAfter,omitempty"`
	SubsetThrough        string                                `json:"subsetThrough,omitempty"`
	EncoderVersion       int                                   `json:"encoderVersion,omitempty"`
	BodyJSON             string                                `json:"bodyJson,omitempty"`
	BodySHA256           string                                `json:"bodySha256,omitempty"`
	BodyBytes            int64                                 `json:"bodyBytes,omitempty"`
	ObservationCount     int64                                 `json:"observationCount,omitempty"`
	Lookup               *localmatrix.PaidChatTerminalLookup   `json:"lookup,omitempty"`
	LookupDigest         string                                `json:"lookupDigest,omitempty"`
	BindingDigest        string                                `json:"bindingDigest,omitempty"`
	MemberDigest         string                                `json:"memberDigest,omitempty"`
}

func (runtime *Runtime) ReadSavedPaidChatUpload(connectionID, generation, controlOrigin, actorID, installationID, batchID string) (string, error) {
	if len(controlOrigin) > 512 || len(actorID) > 1024 || len(installationID) > 1024 || len(batchID) != 64 ||
		!utf8.ValidString(controlOrigin) || !utf8.ValidString(actorID) || !utf8.ValidString(installationID) {
		return "", errors.New("invalid saved upload identity")
	}
	if !runtime.uploadMu.TryLock() {
		return "", errors.New("paid upload is busy")
	}
	defer runtime.uploadMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	if runtime.closed || runtime.network != "whatsapp" || connectionID != runtime.connectionID || generation != runtime.generation {
		runtime.mu.Unlock()
		return "", errors.New("local connector changed")
	}
	var account sql.NullString
	err := runtime.db.QueryRowContext(ctx, `SELECT CASE WHEN typeof(scope.account_id)='text' AND length(CAST(scope.account_id AS BLOB)) BETWEEN 1 AND 256 THEN scope.account_id END
 FROM local_paid_upload_batch AS batch JOIN local_paid_prep_scope AS scope ON scope.scope_id=batch.scope_id
 WHERE batch.batch_id=? AND scope.control_origin=? AND scope.actor_id=? AND scope.installation_id=? AND scope.local_connection_id=?`,
		batchID, controlOrigin, actorID, installationID, connectionID).Scan(&account)
	if err != nil || !account.Valid {
		runtime.mu.Unlock()
		return "", errors.New("saved upload identity unavailable")
	}
	capture, err := runtime.preparationCapture(connectionID, generation, account.String)
	runtime.mu.Unlock()
	if err != nil {
		encoded, encodeErr := json.Marshal(savedPaidUploadEnvelope{Version: 1, Kind: "saved_blocked", ConnectionID: connectionID,
			Generation: generation, BatchID: batchID, Reason: "source_unavailable"})
		return string(encoded), encodeErr
	}
	// A current invocation capability and a fresh source IQ authorize the read;
	// neither replaces the generation persisted in the original upload body.
	if _, err = capture.inner.TryFetchPrivacySettings(ctx, true); err != nil || ctx.Err() != nil {
		encoded, encodeErr := json.Marshal(savedPaidUploadEnvelope{Version: 1, Kind: "saved_blocked", ConnectionID: connectionID,
			Generation: generation, BatchID: batchID, Reason: "source_unavailable"})
		return string(encoded), encodeErr
	}
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	current, err := runtime.preparationCapture(connectionID, generation, account.String)
	if err != nil || current != capture || ctx.Err() != nil {
		encoded, encodeErr := json.Marshal(savedPaidUploadEnvelope{Version: 1, Kind: "saved_blocked", ConnectionID: connectionID,
			Generation: generation, BatchID: batchID, Reason: "source_changed"})
		return string(encoded), encodeErr
	}
	runtime.whatsAppSource.mu.RLock()
	defer runtime.whatsAppSource.mu.RUnlock()
	if !runtime.whatsAppSource.current(capture) {
		encoded, encodeErr := json.Marshal(savedPaidUploadEnvelope{Version: 1, Kind: "saved_blocked", ConnectionID: connectionID,
			Generation: generation, BatchID: batchID, Reason: "source_changed"})
		return string(encoded), encodeErr
	}
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		return "", errors.New("paid upload storage unavailable")
	}
	defer txn.Rollback()
	if err = verifyPaidUploadLogin(ctx, txn, capture); err != nil {
		encoded, encodeErr := json.Marshal(savedPaidUploadEnvelope{Version: 1, Kind: "saved_blocked", ConnectionID: connectionID,
			Generation: generation, BatchID: batchID, Reason: "source_changed"})
		return string(encoded), encodeErr
	}
	saved, err := runtime.store.ReadSavedPaidChatUpload(ctx, txn, controlOrigin, actorID, installationID, batchID)
	if err != nil {
		return "", errors.New("saved upload snapshot unavailable")
	}
	envelope := savedPaidUploadEnvelope{Version: 1, Kind: saved.Kind, ConnectionID: connectionID, Generation: generation, BatchID: batchID, Reason: saved.Reason}
	if saved.Kind == "saved_ready" && saved.Scope.AccountID != capture.accountID {
		envelope.Kind, envelope.Reason = "saved_blocked", "source_changed"
		saved.Kind = "saved_blocked"
	}
	if saved.Kind == "saved_ready" {
		upload := saved.Upload
		envelope.OriginalGeneration, envelope.OriginalTransport, envelope.Scope = saved.OriginalGeneration, &saved.OriginalTransport, &saved.Scope
		envelope.ScopeID, envelope.WindowID = strconv.FormatInt(upload.ScopeID, 10), strconv.FormatInt(upload.Window.ID, 10)
		envelope.WindowAfter, envelope.WindowThrough = strconv.FormatInt(upload.Window.AfterSequence, 10), strconv.FormatInt(upload.Window.ThroughSequence, 10)
		envelope.WindowIdentityDigest = upload.Window.IdentityDigest
		envelope.SubsetAfter, envelope.SubsetThrough = strconv.FormatInt(upload.SubsetAfter, 10), strconv.FormatInt(upload.SubsetThrough, 10)
		envelope.EncoderVersion, envelope.BodyJSON, envelope.BodySHA256 = upload.EncoderVersion, upload.BodyJSON, upload.BodySHA256
		envelope.BodyBytes, envelope.ObservationCount = upload.BodyBytes, upload.ObservationCount
		envelope.Lookup, envelope.LookupDigest, envelope.BindingDigest, envelope.MemberDigest = &saved.Lookup, saved.LookupDigest, saved.BindingDigest, saved.MemberDigest
	}
	encoded, err := json.Marshal(envelope)
	if err != nil || len(encoded) > 3*localmatrix.MaxPaidUploadBytes {
		return "", errors.New("saved upload envelope exceeds limit")
	}
	if ctx.Err() != nil || !runtime.whatsAppSource.current(capture) {
		blocked, encodeErr := json.Marshal(savedPaidUploadEnvelope{Version: 1, Kind: "saved_blocked", ConnectionID: connectionID,
			Generation: generation, BatchID: batchID, Reason: "source_changed"})
		return string(blocked), encodeErr
	}
	if err = txn.Commit(); err != nil {
		return "", errors.New("saved upload read failed")
	}
	if ctx.Err() != nil || !runtime.whatsAppSource.current(capture) {
		blocked, encodeErr := json.Marshal(savedPaidUploadEnvelope{Version: 1, Kind: "saved_blocked", ConnectionID: connectionID,
			Generation: generation, BatchID: batchID, Reason: "source_changed"})
		return string(blocked), encodeErr
	}
	return string(encoded), nil
}

func (runtime *Runtime) ReadPaidChatUpload(connectionID, generation, encodedScope, windowID, subsetAfter, encodedTransport string) (string, error) {
	scope, err := decodePreparationScope(encodedScope)
	if err != nil {
		return "", err
	}
	transport, err := decodePaidUploadTransport(encodedTransport)
	if err != nil {
		return "", err
	}
	if scope.ConnectionID != connectionID || !recentEventCursor.MatchString(windowID) ||
		(subsetAfter != "0" && !recentEventCursor.MatchString(subsetAfter)) {
		return "", errors.New("invalid paid upload window")
	}
	window, err := strconv.ParseInt(windowID, 10, 64)
	if err != nil || window <= 0 {
		return "", errors.New("invalid paid upload window")
	}
	after, err := strconv.ParseInt(subsetAfter, 10, 64)
	if err != nil || after < 0 {
		return "", errors.New("invalid paid upload subset")
	}
	if !runtime.uploadMu.TryLock() {
		return "", errors.New("paid upload is busy")
	}
	defer runtime.uploadMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	capture, err := runtime.preparationCapture(connectionID, generation, scope.AccountID)
	runtime.mu.Unlock()
	if err != nil {
		return "", err
	}
	// This must be a fresh credential-bound IQ outside all Runtime/store locks.
	if _, err = capture.inner.TryFetchPrivacySettings(ctx, true); err != nil || ctx.Err() != nil {
		return "", errors.New("paid upload source unavailable")
	}
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	current, err := runtime.preparationCapture(connectionID, generation, scope.AccountID)
	if err != nil || current != capture || ctx.Err() != nil {
		return "", errors.New("paid upload source changed")
	}
	runtime.whatsAppSource.mu.RLock()
	defer runtime.whatsAppSource.mu.RUnlock()
	if !runtime.whatsAppSource.current(capture) {
		return "", errors.New("paid upload source changed")
	}
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		return "", errors.New("paid upload storage unavailable")
	}
	defer txn.Rollback()
	if err = verifyPaidUploadLogin(ctx, txn, capture); err != nil {
		return "", err
	}
	saved, err := runtime.store.ReadPaidChatUpload(ctx, txn, scope, generation, window, after, transport)
	if err != nil {
		return "", errors.New("paid upload snapshot unavailable")
	}
	envelope := paidUploadEnvelope{Version: 1, Kind: saved.Kind, ConnectionID: connectionID, Generation: generation, Scope: scope,
		ScopeID: strconv.FormatInt(saved.ScopeID, 10), WindowID: strconv.FormatInt(saved.Window.ID, 10), WindowAfter: strconv.FormatInt(saved.Window.AfterSequence, 10),
		WindowThrough: strconv.FormatInt(saved.Window.ThroughSequence, 10), WindowIdentityDigest: saved.Window.IdentityDigest, SubsetAfter: strconv.FormatInt(saved.SubsetAfter, 10)}
	if saved.Kind != "attempts_exhausted" && saved.Kind != "saved_upload_unresolved" {
		envelope.Pending = &saved.Pending
		envelope.Deferred = &saved.Deferred
	}
	if saved.Kind == "ready" {
		envelope.SubsetThrough = strconv.FormatInt(saved.SubsetThrough, 10)
		envelope.EncoderVersion = saved.EncoderVersion
		envelope.BatchID = saved.BatchID
		envelope.BodyJSON = saved.BodyJSON
		envelope.BodySHA256 = saved.BodySHA256
		envelope.BodyBytes = saved.BodyBytes
		envelope.ObservationCount = saved.ObservationCount
	} else if saved.Kind == "unreplayable" {
		envelope.BatchID = saved.BatchID
		envelope.BodySHA256 = saved.BodySHA256
		envelope.Reason = saved.Reason
	} else if saved.Kind == "saved_upload_unresolved" {
		envelope.Reason = saved.Reason
	}
	encoded, err := json.Marshal(envelope)
	if err != nil || len(encoded) > 3*localmatrix.MaxPaidUploadBytes {
		return "", errors.New("paid upload envelope exceeds limit")
	}
	if ctx.Err() != nil || !runtime.whatsAppSource.current(capture) {
		return "", errors.New("paid upload source changed")
	}
	if err = txn.Commit(); err != nil {
		return "", errors.New("paid upload metadata commit failed")
	}
	if ctx.Err() != nil || !runtime.whatsAppSource.current(capture) {
		return "", errors.New("paid upload source changed")
	}
	return string(encoded), nil
}

func (runtime *Runtime) RecordPaidChatUploadResult(connectionID, generation, encodedScope, batchID, bodySHA256, encodedTransport, encodedResult string) error {
	scope, err := decodePreparationScope(encodedScope)
	if err != nil {
		return err
	}
	transport, err := decodePaidUploadTransport(encodedTransport)
	if err != nil {
		return err
	}
	if scope.ConnectionID != connectionID || len(encodedResult) > 4096 || !utf8.ValidString(encodedResult) {
		return errors.New("invalid paid upload result")
	}
	var result struct {
		Kind string `json:"kind"`
	}
	decoder := json.NewDecoder(strings.NewReader(encodedResult))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&result) != nil || decoder.Decode(new(any)) != io.EOF || (result.Kind != "received" && result.Kind != "unreplayable") {
		return errors.New("invalid paid upload result")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	capture, err := runtime.preparationCapture(connectionID, generation, scope.AccountID)
	if err != nil {
		return err
	}
	runtime.whatsAppSource.mu.RLock()
	defer runtime.whatsAppSource.mu.RUnlock()
	if !runtime.whatsAppSource.current(capture) {
		return errors.New("paid upload source changed")
	}
	txn, err := runtime.db.BeginTx(ctx, nil)
	if err != nil {
		return errors.New("paid upload storage unavailable")
	}
	defer txn.Rollback()
	if err = verifyPaidUploadLogin(ctx, txn, capture); err != nil {
		return err
	}
	if err = runtime.store.RecordPaidChatUploadResult(ctx, txn, scope, generation, batchID, bodySHA256, transport, result.Kind); err != nil {
		return errors.New("paid upload result no longer matches")
	}
	if ctx.Err() != nil || !runtime.whatsAppSource.current(capture) {
		return errors.New("paid upload source changed")
	}
	if err = txn.Commit(); err != nil {
		return errors.New("paid upload result commit failed")
	}
	return nil
}
