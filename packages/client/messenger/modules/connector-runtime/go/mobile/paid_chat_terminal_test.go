package mobile

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"telephone.computer/connector-runtime/localmatrix"
)

func terminalTestDigest(t *testing.T, domain string, fields []string) string {
	t.Helper()
	length := len(domain) + 1 + 4
	for _, field := range fields {
		length += 4 + len(field)
	}
	framed := make([]byte, length)
	copy(framed, domain)
	offset := len(domain) + 1
	binary.BigEndian.PutUint32(framed[offset:], uint32(len(fields)))
	offset += 4
	for _, field := range fields {
		binary.BigEndian.PutUint32(framed[offset:], uint32(len(field)))
		offset += 4
		copy(framed[offset:], field)
		offset += len(field)
	}
	digest := sha256.Sum256(framed)
	return hex.EncodeToString(digest[:])
}

func TestPaidChatTerminalRuntimeListsRetainedBatchAfterReopenWithoutSourceSocket(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456811")
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	// Reopen to ensure the retained batch is read through the current native
	// Runtime generation, while the synthetic source remains disconnected.
	runtime, err = Open("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close reopened WhatsApp runtime: %v", err)
		}
	})
	accountID := string(login.ID)
	epoch, err := runtime.store.RecordFirstWhatsAppLineage(context.Background(), "telephone-computer-whatsapp", accountID, "synthetic-attempt")
	if err != nil {
		t.Fatal(err)
	}
	scope := localmatrix.PaidPreparationScope{
		Version: 1, ControlOrigin: "https://control.example", ActorID: "actor", InstallationID: "installation-one",
		RegistrationID: "registration", SourceLinkID: "source-link", OwnerConnectionID: "owner-connection",
		ConnectionID: runtime.connectionID, Network: "whatsapp", AccountID: accountID, LinkEpoch: epoch,
		GroupID: "paid-group", PortalID: "chat", AccessRevision: 1, RuleRevision: 1,
		SelectionMode: "explicit", AssignmentID: "assignment", AssignmentEpoch: 1,
	}
	now := time.Date(2026, 10, 3, 0, 0, 0, 0, time.UTC)
	message := localmatrix.InboundMessage{Network: "whatsapp", AccountID: accountID, PortalID: scope.PortalID,
		ReceiverID: accountID, MessageID: "synthetic-message", PartID: "0", RevisionID: "0", SenderID: "peer",
		SourceTime: now, OriginalMessageAt: &now, Text: "synthetic retained source text"}
	eventID, err := runtime.store.SaveInbound(context.Background(), message)
	if err != nil {
		t.Fatal(err)
	}
	txn, err := runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	prepared, err := runtime.store.PreparePaidChatWindow(context.Background(), txn, scope, 0)
	if err != nil || prepared.Kind != "prepared" || prepared.Window == nil {
		_ = txn.Rollback()
		t.Fatalf("prepare persisted batch scope = %+v, %v", prepared, err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	transport := paidUploadTestTransport()
	txn, err = runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	batch, err := runtime.store.ReadPaidChatUpload(context.Background(), txn, scope, strings.Repeat("a", 48), prepared.Window.Window.ID, 0, transport)
	if err != nil || batch.Kind != "ready" {
		_ = txn.Rollback()
		t.Fatalf("create retained producer batch = %+v, %v", batch, err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	txn, err = runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := runtime.store.RecordPaidChatUploadResult(context.Background(), txn, scope, strings.Repeat("a", 48), batch.BatchID, batch.BodySHA256, transport, "received"); err != nil {
		_ = txn.Rollback()
		t.Fatal(err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	// Check the reopened runtime's client: the first runtime's client closed with it.
	restored := runtime.bridge.GetCachedUserLoginByID(login.ID)
	if restored == nil {
		t.Fatal("saved synthetic login was absent from the reopened bridge cache")
	}
	reopenedClient, ok := restored.Client.(*wa.WhatsAppClient)
	if !ok || reopenedClient.Client == nil || reopenedClient.Client.IsLoggedIn() || reopenedClient.Client.IsConnected() {
		t.Fatal("synthetic source fixture unexpectedly connected")
	}
	encoded, err := runtime.ListPendingPaidChatTerminals(runtime.connectionID, runtime.generation, scope.ControlOrigin, scope.ActorID, scope.InstallationID, "", 10)
	if err != nil {
		t.Fatal(err)
	}
	var listed []localmatrix.PaidChatTerminalLookup
	if err := json.Unmarshal([]byte(encoded), &listed); err != nil || len(listed) != 1 {
		t.Fatalf("retained terminal listing = %s, %v", encoded, err)
	}
	if listed[0].BatchID != batch.BatchID || listed[0].ConnectionGeneration != strings.Repeat("a", 48) || listed[0].BodySHA256 != batch.BodySHA256 {
		t.Fatalf("retained batch lookup = %+v, producer = %+v", listed[0], batch)
	}
	retainedLookup := listed[0]
	foreign, err := runtime.ListPendingPaidChatTerminals(runtime.connectionID, runtime.generation, scope.ControlOrigin, scope.ActorID, "wrong-installation", "", 10)
	if err != nil {
		t.Fatal(err)
	} else if err := json.Unmarshal([]byte(foreign), &listed); err != nil {
		t.Fatal(err)
	} else if len(listed) != 0 {
		t.Fatalf("wrong installation saw retained batch: %s", foreign)
	}
	lookupJSON, _ := json.Marshal(retainedLookup)
	terminalJSON, _ := json.Marshal(localmatrix.PaidChatTerminal{Version: 1, Kind: "committed", Disposition: "complete_for_job", HistoryCoverage: "local_partial",
		LookupDigest: strings.Repeat("1", 64), BindingDigest: strings.Repeat("2", 64), ObservationCount: 1,
		MemberDigest: strings.Repeat("3", 64), CandidateID: strings.Repeat("4", 64), CandidateDigest: strings.Repeat("5", 64),
		AcceptanceID: strings.Repeat("6", 64), AcceptanceDigest: strings.Repeat("7", 64), AcceptedAt: "2026-10-03T00:00:00.000Z"})
	if err := runtime.RecordPaidChatTerminal(runtime.connectionID, runtime.generation, scope.ControlOrigin, scope.ActorID, "wrong-installation", string(lookupJSON), string(terminalJSON)); err == nil {
		t.Fatal("wrong installation recorded a retained batch terminal")
	}
	lookup := retainedLookup
	lookupDigest := terminalTestDigest(t, "telephone.terminal-lookup.lp1", []string{scope.RegistrationID, scope.SourceLinkID,
		scope.OwnerConnectionID, lookup.LocalConnectionID, lookup.ConnectionGeneration, lookup.LinkEpoch,
		lookup.BatchID, lookup.WindowID, lookup.WindowIdentityDigest, lookup.BodySHA256})
	textInt := func(value int64) string { return strconv.FormatInt(value, 10) }
	bindingDigest := terminalTestDigest(t, "telephone.terminal-binding.lp1", []string{scope.ActorID, transport.SessionID,
		scope.RegistrationID, scope.SourceLinkID, scope.OwnerConnectionID, scope.ConnectionID, strings.Repeat("a", 48),
		scope.LinkEpoch, scope.GroupID, scope.Network, scope.AccountID, "0", "", scope.PortalID,
		textInt(scope.AccessRevision), textInt(scope.RuleRevision), scope.AssignmentID, textInt(scope.AssignmentEpoch),
		textInt(prepared.ScopeID), batch.BatchID, textInt(prepared.Window.Window.ID), textInt(prepared.Window.Window.AfterSequence),
		textInt(prepared.Window.Window.ThroughSequence), prepared.Window.Window.IdentityDigest, "0", textInt(batch.SubsetThrough),
		"1", batch.BodySHA256, textInt(batch.BodyBytes), textInt(batch.ObservationCount), transport.ReservationID,
		textInt(transport.WorkerFence), transport.LeaseID, textInt(transport.LeaseGeneration)})
	memberDigest := terminalTestDigest(t, "telephone.terminal-members.lp1", []string{"1", "0", "1", "message", eventID,
		"whatsapp", accountID, "0", "", scope.PortalID, "synthetic-message", "1", "0", "0", ""})
	terminal := localmatrix.PaidChatTerminal{Version: 1, Kind: "committed", Disposition: "complete_for_job", HistoryCoverage: "local_partial",
		LookupDigest: lookupDigest, BindingDigest: bindingDigest, ObservationCount: 1, MemberDigest: memberDigest,
		CandidateID: strings.Repeat("8", 64), CandidateDigest: strings.Repeat("9", 64), AcceptanceID: strings.Repeat("a", 64),
		AcceptanceDigest: strings.Repeat("b", 64), AcceptedAt: "2026-10-03T00:00:00.000Z"}
	lookupJSON, err = json.Marshal(lookup)
	if err != nil {
		t.Fatal(err)
	}
	terminalJSON, err = json.Marshal(terminal)
	if err != nil {
		t.Fatal(err)
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := runtime.RecordPaidChatTerminal(runtime.connectionID, runtime.generation, scope.ControlOrigin, scope.ActorID, scope.InstallationID, string(lookupJSON), string(terminalJSON)); err != nil {
			t.Fatalf("record historical terminal attempt %d: %v", attempt+1, err)
		}
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	runtime, err = Open("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	remaining, err := runtime.ListPendingPaidChatTerminals(runtime.connectionID, runtime.generation, scope.ControlOrigin, scope.ActorID, scope.InstallationID, "", 10)
	if err != nil || remaining != "[]" {
		t.Fatalf("accepted retained batch remained pending after reopen: %s, %v", remaining, err)
	}
}

func TestPaidChatTerminalRuntimeRejectsStaleGenerationAndStrictEncodings(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	lookup := localmatrix.PaidChatTerminalLookup{
		RegistrationID: "registration", SourceLinkID: "source-link", OwnerConnectionID: "owner-connection",
		LocalConnectionID: runtime.connectionID, ConnectionGeneration: runtime.generation,
		LinkEpoch: strings.Repeat("a", 48), BatchID: strings.Repeat("b", 64), WindowID: "1",
		WindowIdentityDigest: strings.Repeat("c", 64), BodySHA256: strings.Repeat("d", 64),
	}
	terminal := localmatrix.PaidChatTerminal{
		Version: 1, Kind: "committed", Disposition: "complete_for_job", HistoryCoverage: "local_partial",
		LookupDigest: strings.Repeat("e", 64), BindingDigest: strings.Repeat("f", 64), ObservationCount: 1,
		MemberDigest: strings.Repeat("1", 64), CandidateID: strings.Repeat("2", 64), CandidateDigest: strings.Repeat("3", 64),
		AcceptanceID: strings.Repeat("4", 64), AcceptanceDigest: strings.Repeat("5", 64), AcceptedAt: "2026-10-03T00:00:00.000Z",
	}
	encode := func(value any) string {
		t.Helper()
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		return string(encoded)
	}
	encodedLookup, encodedTerminal := encode(lookup), encode(terminal)
	identity := func(installation string) (string, string, string, string, string) {
		return runtime.connectionID, runtime.generation, "https://control.example", "actor", installation
	}
	for _, input := range []struct {
		name, lookup, terminal string
	}{
		{name: "lookup unknown field", lookup: strings.TrimSuffix(encodedLookup, "}") + `,"extra":true}`, terminal: encodedTerminal},
		{name: "lookup trailing value", lookup: encodedLookup + `{}`, terminal: encodedTerminal},
		{name: "terminal unknown field", lookup: encodedLookup, terminal: strings.TrimSuffix(encodedTerminal, "}") + `,"extra":true}`},
		{name: "terminal trailing value", lookup: encodedLookup, terminal: encodedTerminal + `{}`},
		{name: "terminal null count", lookup: encodedLookup, terminal: strings.Replace(encodedTerminal, `"observationCount":1`, `"observationCount":null`, 1)},
	} {
		t.Run(input.name, func(t *testing.T) {
			connection, generation, origin, actor, installation := identity("installation-one")
			if err := runtime.RecordPaidChatTerminal(connection, generation, origin, actor, installation, input.lookup, input.terminal); err == nil {
				t.Fatal("malformed terminal payload was accepted")
			}
		})
	}
	connection, _, origin, actor, installation := identity("installation-one")
	if err := runtime.RecordPaidChatTerminal(connection, "stale-generation", origin, actor, installation, encodedLookup, encodedTerminal); err == nil || err.Error() != "local connector changed" {
		t.Fatalf("stale generation error = %v", err)
	}
	if _, err := runtime.ListPendingPaidChatTerminals(connection, "stale-generation", origin, actor, installation, "", 10); err == nil || err.Error() != "local connector changed" {
		t.Fatalf("stale generation listing error = %v", err)
	}
}
