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
