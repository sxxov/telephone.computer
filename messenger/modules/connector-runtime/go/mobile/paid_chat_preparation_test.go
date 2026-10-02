package mobile

import (
	"encoding/json"
	"strings"
	"testing"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"telephone.computer/connector-runtime/localmatrix"
)

func validPreparationScope(runtime *Runtime, accountID string) localmatrix.PaidPreparationScope {
	return localmatrix.PaidPreparationScope{
		Version: 1, ControlOrigin: "https://control.example", ActorID: "actor-one",
		InstallationID: "installation-one", RegistrationID: "registration-one",
		SourceLinkID: "source-link-one", OwnerConnectionID: "owner-connection-one",
		ConnectionID: runtime.connectionID, Network: "whatsapp", AccountID: accountID,
		LinkEpoch: strings.Repeat("a", 48), GroupID: "paid-group-one", PortalID: "portal-one",
		AccessRevision: 3, RuleRevision: 4, SelectionMode: "explicit",
		AssignmentID: "assignment-one", AssignmentEpoch: 5,
	}
}

func encodePreparationScope(t *testing.T, scope localmatrix.PaidPreparationScope) string {
	t.Helper()
	encoded, err := json.Marshal(scope)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func TestWhatsAppPreparationOperationsRejectStaleNativeHandles(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	if _, err := runtime.ReadWhatsAppPreparationLink("stale", runtime.generation, "60123456795"); err == nil {
		t.Fatal("stale connection read returned preparation link")
	}
	if _, err := runtime.ReadWhatsAppPreparationLink(runtime.connectionID, "stale", "60123456795"); err == nil {
		t.Fatal("stale generation read returned preparation link")
	}
	encoded := encodePreparationScope(t, validPreparationScope(runtime, "60123456795"))
	if _, err := runtime.PreparePaidChatWindow("stale", runtime.generation, encoded, "0"); err == nil {
		t.Fatal("stale connection prepared a window")
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.ReadWhatsAppPreparationLink(runtime.connectionID, runtime.generation, "60123456795"); err == nil {
		t.Fatal("closed runtime read a preparation link")
	}
	if _, err := runtime.PreparePaidChatWindow(runtime.connectionID, runtime.generation, encoded, "0"); err == nil {
		t.Fatal("closed runtime prepared a window")
	}
}

func TestWhatsAppPreparationLinkRequiresOwnedLiveFlags(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456796")
	inner := login.Client.(*wa.WhatsAppClient).Client
	if inner.IsLoggedIn() || inner.IsConnected() {
		t.Fatal("offline fixture unexpectedly has live auth or transport")
	}
	if _, err := runtime.ReadWhatsAppPreparationLink(runtime.connectionID, runtime.generation, string(login.ID)); err == nil {
		t.Fatal("false native source flags exposed a preparation link")
	}
	encoded := encodePreparationScope(t, validPreparationScope(runtime, string(login.ID)))
	if _, err := runtime.PreparePaidChatWindow(runtime.connectionID, runtime.generation, encoded, "0"); err == nil {
		t.Fatal("false native source flags prepared a paid chat window")
	}
}

func TestPaidPreparationBoundsAndStrictScopeFailBeforeSQL(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	encodedValid := encodePreparationScope(t, validPreparationScope(runtime, "60123456797"))
	inputs := []struct {
		name  string
		scope string
	}{
		{name: "oversized", scope: strings.Repeat(" ", 32*1024+1)},
		{name: "null", scope: "null"},
		{name: "array", scope: "[]"},
		{name: "unknown field", scope: strings.TrimSuffix(encodedValid, "}") + `,"extra":true}`},
		{name: "missing revision", scope: `{"version":1}`},
		{name: "null revision", scope: strings.Replace(encodedValid, `"accessRevision":3`, `"accessRevision":null`, 1)},
		{name: "invalid origin", scope: strings.Replace(encodedValid, "https://control.example", "https://control.example/path", 1)},
	}
	if err := runtime.store.CloseContextTimeIndex(); err != nil {
		t.Fatalf("drain local context index before closing test database: %v", err)
	}
	if err := runtime.db.Close(); err != nil {
		t.Fatal(err)
	}
	for _, input := range inputs {
		t.Run(input.name, func(t *testing.T) {
			_, err := runtime.PreparePaidChatWindow(runtime.connectionID, runtime.generation, input.scope, "0")
			if err == nil {
				t.Fatal("invalid scope was accepted")
			}
			if strings.Contains(strings.ToLower(err.Error()), "storage") || strings.Contains(strings.ToLower(err.Error()), "database") {
				t.Fatalf("invalid scope reached SQL instead of failing validation: %v", err)
			}
		})
	}
	if _, err := runtime.PreparePaidChatWindow(runtime.connectionID, runtime.generation, encodedValid, "00"); err == nil || !strings.Contains(err.Error(), "cursor") {
		t.Fatalf("noncanonical cursor error = %v", err)
	}
}

func TestPaidPreparationScopeMissingNullAndUnknownNumericValuesAreRejected(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	base := encodePreparationScope(t, validPreparationScope(runtime, "60123456798"))
	for _, encoded := range []string{
		strings.Replace(base, `"assignmentEpoch":5`, `"assignmentEpoch":null`, 1),
		strings.Replace(base, `"ruleRevision":4`, `"ruleRevision":1.5`, 1),
		strings.Replace(base, `"accessRevision":3`, `"accessRevision":9007199254740992`, 1),
	} {
		if _, err := runtime.PreparePaidChatWindow(runtime.connectionID, runtime.generation, encoded, "0"); err == nil {
			t.Fatalf("invalid numeric scope accepted: %s", encoded)
		}
	}
}
