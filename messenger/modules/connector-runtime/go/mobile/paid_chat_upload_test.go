package mobile

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"telephone.computer/connector-runtime/localmatrix"
)

func paidUploadTestTransport() localmatrix.PaidUploadTransport {
	return localmatrix.PaidUploadTransport{
		Version: 1, SessionID: "session-a", ReservationID: "reservation-a", GrantID: "grant-a",
		SocketID: "socket-a", LeaseID: "lease-a", LeaseGeneration: 1, WorkerFence: 1,
	}
}

func encodePaidUploadTestTransport(t *testing.T, transport localmatrix.PaidUploadTransport) string {
	t.Helper()
	encoded, err := json.Marshal(transport)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func TestPaidUploadTransportDecodingIsBoundedAndStrict(t *testing.T) {
	valid := encodePaidUploadTestTransport(t, paidUploadTestTransport())
	for _, input := range []struct {
		name    string
		encoded string
	}{
		{name: "oversized", encoded: strings.Repeat(" ", 16385)},
		{name: "invalid UTF-8", encoded: string([]byte{'{', 0xff, '}'})},
		{name: "trailing value", encoded: valid + `{}`},
		{name: "unknown field", encoded: strings.TrimSuffix(valid, "}") + `,"extra":true}`},
		{name: "missing worker fence", encoded: strings.Replace(valid, `,"workerFence":1`, "", 1)},
		{name: "null generation", encoded: strings.Replace(valid, `"leaseGeneration":1`, `"leaseGeneration":null`, 1)},
		{name: "invalid fence", encoded: strings.Replace(valid, `"workerFence":1`, `"workerFence":0`, 1)},
	} {
		t.Run(input.name, func(t *testing.T) {
			if _, err := decodePaidUploadTransport(input.encoded); err == nil {
				t.Fatal("invalid transport was accepted")
			}
		})
	}
	decoded, err := decodePaidUploadTransport(valid)
	if err != nil || decoded != paidUploadTestTransport() {
		t.Fatalf("valid transport decoded as %+v, error=%v", decoded, err)
	}
}

func TestPaidUploadRejectsStaleClosedAndForeignHandles(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	encodedScope := encodePreparationScope(t, validPreparationScope(runtime, "60123456801"))
	transport := encodePaidUploadTestTransport(t, paidUploadTestTransport())
	for _, input := range []struct {
		name         string
		connectionID string
		generation   string
		scope        string
	}{
		{name: "stale connection", connectionID: "stale", generation: runtime.generation, scope: encodedScope},
		{name: "stale generation", connectionID: runtime.connectionID, generation: "stale", scope: encodedScope},
		{name: "foreign scope", connectionID: runtime.connectionID, generation: runtime.generation,
			scope: encodePreparationScope(t, func() localmatrix.PaidPreparationScope {
				scope := validPreparationScope(runtime, "60123456801")
				scope.ConnectionID = "foreign"
				return scope
			}())},
	} {
		t.Run(input.name, func(t *testing.T) {
			if body, err := runtime.ReadPaidChatUpload(input.connectionID, input.generation, input.scope, "1", "0", transport); err == nil || body != "" {
				t.Fatalf("invalid handle exposed upload body %q, error=%v", body, err)
			}
		})
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if body, err := runtime.ReadPaidChatUpload(runtime.connectionID, runtime.generation, encodedScope, "1", "0", transport); err == nil || body != "" {
		t.Fatalf("closed runtime exposed upload body %q, error=%v", body, err)
	}
	if err := runtime.RecordPaidChatUploadResult(runtime.connectionID, runtime.generation, encodedScope, "batch", strings.Repeat("a", 64), transport, `{"kind":"received"}`); err == nil {
		t.Fatal("closed runtime accepted an upload result")
	}
}

func TestPaidUploadTryLockDeniesConcurrentRead(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456802")
	encodedScope := encodePreparationScope(t, validPreparationScope(runtime, string(login.ID)))
	runtime.uploadMu.Lock()
	defer runtime.uploadMu.Unlock()
	body, err := runtime.ReadPaidChatUpload(runtime.connectionID, runtime.generation, encodedScope, "1", "0", encodePaidUploadTestTransport(t, paidUploadTestTransport()))
	if err == nil || err.Error() != "paid upload is busy" || body != "" {
		t.Fatalf("busy upload read body=%q error=%v", body, err)
	}
}

func TestPaidUploadReadReturnsNoBodyWhenNativeFlagsAreFalse(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456803")
	inner := login.Client.(*wa.WhatsAppClient).Client
	if inner.IsLoggedIn() || inner.IsConnected() {
		t.Fatal("offline fixture unexpectedly has live source flags")
	}
	encodedScope := encodePreparationScope(t, validPreparationScope(runtime, string(login.ID)))
	body, err := runtime.ReadPaidChatUpload(runtime.connectionID, runtime.generation, encodedScope, "1", "0", encodePaidUploadTestTransport(t, paidUploadTestTransport()))
	if err == nil || body != "" {
		t.Fatalf("offline source exposed upload body %q, error=%v", body, err)
	}
}

func TestPaidUploadLoginMetadataMustMatchCapturedDevice(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456804")
	source := runtime.whatsAppSource
	source.mu.RLock()
	capture, ok := source.captures[string(login.ID)]
	source.mu.RUnlock()
	if !ok || capture.deviceID == 0 {
		t.Fatal("offline fixture did not publish its device capture")
	}
	metadata, err := json.Marshal(&waid.UserLoginMetadata{WADeviceID: capture.deviceID + 1})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.db.Exec(`UPDATE user_login SET metadata=? WHERE bridge_id=? AND user_mxid=? AND id=?`,
		string(metadata), capture.bridgeID, capture.ownerID, capture.accountID); err != nil {
		t.Fatal(err)
	}
	txn, err := runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	err = verifyPaidUploadLogin(context.Background(), txn, capture)
	_ = txn.Rollback()
	if err == nil || err.Error() != "paid upload login changed" {
		t.Fatalf("mismatched persisted device metadata error = %v", err)
	}
}

func TestPaidUploadResultDecoderRejectsMalformedBodies(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	encodedScope := encodePreparationScope(t, validPreparationScope(runtime, "60123456805"))
	for _, result := range []string{
		`{"kind":"received","extra":true}`,
		`{"kind":"received"}{}`,
		`{"kind":"unknown"}`,
		strings.Repeat(" ", 4097),
	} {
		err := runtime.RecordPaidChatUploadResult(runtime.connectionID, runtime.generation, encodedScope, "batch", strings.Repeat("a", 64), encodePaidUploadTestTransport(t, paidUploadTestTransport()), result)
		if err == nil || !strings.Contains(err.Error(), "result") {
			t.Fatalf("malformed upload result %q error = %v", result[:min(len(result), 40)], err)
		}
	}
}

func TestPaidUploadEnvelopeMarshalingKeepsOnlySchemaFieldsAndPreservesZeroCounts(t *testing.T) {
	scope := localmatrix.PaidPreparationScope{Version: 1, ControlOrigin: "https://control.example", ActorID: "actor",
		InstallationID: "installation", RegistrationID: "registration", SourceLinkID: "source-link", OwnerConnectionID: "owner-connection",
		ConnectionID: strings.Repeat("1", 48), Network: "whatsapp", AccountID: "account", LinkEpoch: strings.Repeat("a", 48),
		GroupID: "group", PortalID: "portal", AccessRevision: 1, RuleRevision: 1, SelectionMode: "explicit", AssignmentID: "assignment", AssignmentEpoch: 1}
	base := paidUploadEnvelope{Version: 1, Kind: "attempts_exhausted", ConnectionID: scope.ConnectionID,
		Generation: strings.Repeat("2", 48), Scope: scope, ScopeID: "1", WindowID: "2", WindowAfter: "0",
		WindowThrough: "10", WindowIdentityDigest: strings.Repeat("b", 64), SubsetAfter: "0"}
	encoded, err := json.Marshal(base)
	if err != nil {
		t.Fatal(err)
	}
	scopeJSON, err := json.Marshal(scope)
	if err != nil {
		t.Fatal(err)
	}
	expected := `{"version":1,"kind":"attempts_exhausted","connectionId":"` + scope.ConnectionID + `","generation":"` + strings.Repeat("2", 48) + `","scope":` + string(scopeJSON) + `,"scopeId":"1","windowId":"2","windowAfter":"0","windowThrough":"10","windowIdentityDigest":"` + strings.Repeat("b", 64) + `","subsetAfter":"0"}`
	if string(encoded) != expected {
		t.Fatalf("attempts_exhausted envelope JSON = %s, want %s", encoded, expected)
	}
	var exhausted map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &exhausted); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"version", "kind", "connectionId", "generation", "scope", "scopeId", "windowId", "windowAfter", "windowThrough", "windowIdentityDigest", "subsetAfter"} {
		if _, ok := exhausted[field]; !ok {
			t.Errorf("attempts_exhausted envelope omitted required field %q: %s", field, encoded)
		}
	}
	for _, field := range []string{"pending", "deferred", "subsetThrough", "encoderVersion", "batchId", "bodyJson", "bodySha256", "bodyBytes", "observationCount", "reason", "committed", "rawBody", "transcript"} {
		if _, ok := exhausted[field]; ok {
			t.Errorf("attempts_exhausted envelope included forbidden or absent field %q: %s", field, encoded)
		}
	}

	for _, kind := range []string{"ready", "empty"} {
		t.Run(kind, func(t *testing.T) {
			pending, deferred := int64(0), int64(0)
			envelope := base
			envelope.Kind, envelope.Pending, envelope.Deferred = kind, &pending, &deferred
			if kind == "ready" {
				envelope.SubsetThrough, envelope.EncoderVersion = "10", 1
				envelope.BatchID, envelope.BodyJSON, envelope.BodySHA256 = "batch", `{"version":2}`, strings.Repeat("c", 64)
				envelope.BodyBytes, envelope.ObservationCount = 14, 1
			}
			encoded, err := json.Marshal(envelope)
			if err != nil {
				t.Fatal(err)
			}
			var decoded map[string]json.RawMessage
			if err := json.Unmarshal(encoded, &decoded); err != nil {
				t.Fatal(err)
			}
			if string(decoded["pending"]) != "0" || string(decoded["deferred"]) != "0" {
				t.Fatalf("zero counters were omitted or changed: %s", encoded)
			}
			if kind == "empty" {
				for _, field := range []string{"subsetThrough", "encoderVersion", "batchId", "bodyJson", "bodySha256", "bodyBytes", "observationCount"} {
					if _, ok := decoded[field]; ok {
						t.Errorf("empty envelope included ready-only field %q: %s", field, encoded)
					}
				}
			}
		})
	}
}
