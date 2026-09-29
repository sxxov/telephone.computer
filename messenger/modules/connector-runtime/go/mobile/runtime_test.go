package mobile

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
	"telephone.computer/connector-runtime/localmatrix"
)

func TestWhatsAppPhoneSubmissionStaysBoundToAwaitingAttempt(t *testing.T) {
	done := make(chan struct{})
	close(done)
	attempt := &whatsAppLoginAttempt{
		id: "attempt-a", cancel: func() {}, done: done, phoneNumber: make(chan string, 1),
		latest: loginStatus{Status: "phone_number_required"},
	}
	runtime := &Runtime{network: "whatsapp", connectionID: "connection-a", generation: "generation-a", attempt: attempt}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "wrong-attempt", "+60123456789"); err == nil {
		t.Fatal("foreign login attempt submitted a phone number")
	}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "attempt-a", "0123456789"); err == nil {
		t.Fatal("non-international phone number was accepted")
	}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "attempt-a", "+60123456789"); err != nil {
		t.Fatal(err)
	}
	if got := <-attempt.phoneNumber; got != "+60123456789" {
		t.Fatal("submitted phone number changed")
	}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "attempt-a", "+60123456789"); err == nil {
		t.Fatal("duplicate phone submission was accepted")
	}
	if err := runtime.CancelWhatsAppPhoneLogin("connection-a", "generation-a", "attempt-a"); err != nil {
		t.Fatal(err)
	}
	if err := runtime.SubmitWhatsAppPhoneNumber("connection-a", "generation-a", "attempt-a", "+60123456789"); err == nil {
		t.Fatal("cancelled phone attempt accepted input")
	}
}

func TestWhatsAppPhoneLoginRequestsInputBeforeSourceConnection(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	var identity struct {
		ConnectionID string `json:"connectionId"`
		Generation   string `json:"generation"`
	}
	if err := json.Unmarshal([]byte(runtime.Identity()), &identity); err != nil {
		t.Fatal(err)
	}
	started, err := runtime.StartWhatsAppPhoneLogin(identity.ConnectionID, identity.Generation)
	if err != nil {
		t.Fatal(err)
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(started), &status); err != nil || status.Status != "starting" || status.AttemptID == "" {
		t.Fatalf("invalid phone login start: %+v, %v", status, err)
	}
	next, err := runtime.NextWhatsAppPhoneLoginStep(identity.ConnectionID, identity.Generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(next), &status); err != nil || status.Status != "phone_number_required" {
		t.Fatalf("phone login did not request input: %+v, %v", status, err)
	}
	if err := runtime.CancelWhatsAppPhoneLogin(identity.ConnectionID, identity.Generation, status.AttemptID); err != nil {
		t.Fatal(err)
	}
}

func TestPinnedConnectorsStartWithoutSourceSessions(t *testing.T) {
	for _, network := range []string{"whatsapp", "facebook_messenger", "instagram"} {
		t.Run(network, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), network+".db")
			file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				t.Fatal(err)
			}
			if err := file.Close(); err != nil {
				t.Fatal(err)
			}
			runtime, err := Open(network, path)
			if err != nil {
				t.Fatal(err)
			}
			owner, err := runtime.bridge.GetUserByMXID(context.Background(), localmatrix.OwnerID)
			if err != nil || !owner.Permissions.Login || !owner.Permissions.SendEvents || owner.Permissions.Commands {
				t.Fatalf("local owner permission boundary: %+v, %v", owner, err)
			}
			other, err := runtime.bridge.GetUserByMXID(context.Background(), id.UserID("@other:telephone.local"))
			if err != nil || other.Permissions.Login || other.Permissions.SendEvents {
				t.Fatalf("foreign user permission boundary: %+v, %v", other, err)
			}
			var first struct {
				Version      int    `json:"version"`
				Network      string `json:"network"`
				ConnectionID string `json:"connectionId"`
				Generation   string `json:"generation"`
			}
			if err := json.Unmarshal([]byte(runtime.Identity()), &first); err != nil || first.Version != 1 || first.Network != network || first.ConnectionID == "" || first.Generation == "" {
				t.Fatalf("invalid local runtime identity: %+v, %v", first, err)
			}
			if _, err := runtime.ReadEvents(first.ConnectionID, "stale-generation", "account-1", "0", 1); err == nil {
				t.Fatal("stale local generation read accepted")
			}
			if _, err := runtime.ReadEvents(first.ConnectionID, first.Generation, "account-1", "0", 1); err == nil {
				t.Fatal("unlinked source account read accepted")
			}
			if _, err := runtime.ListLinkedAccounts(first.ConnectionID, "stale-generation", "", 10); err == nil {
				t.Fatal("stale handle listed local accounts")
			}
			inventoryJSON, err := runtime.ListLinkedAccounts(first.ConnectionID, first.Generation, "", 10)
			if err != nil {
				t.Fatal(err)
			}
			var inventory linkedAccountPage
			if err := json.Unmarshal([]byte(inventoryJSON), &inventory); err != nil ||
				inventory.Version != 1 || inventory.Network != network ||
				inventory.ConnectionID != first.ConnectionID ||
				inventory.Generation != first.Generation || len(inventory.Accounts) != 0 ||
				inventory.NextAfterAccountID != "" {
				t.Fatalf("invalid empty local account inventory: %+v, %v", inventory, err)
			}
			if _, err := runtime.ListLinkedAccounts(first.ConnectionID, first.Generation, "", 101); err == nil {
				t.Fatal("unbounded account inventory page accepted")
			}
			if err := runtime.Close(); err != nil {
				t.Fatal(err)
			}
			restarted, err := Open(network, path)
			if err != nil {
				t.Fatal(err)
			}
			defer restarted.Close()
			var second struct {
				ConnectionID string `json:"connectionId"`
				Generation   string `json:"generation"`
			}
			if err := json.Unmarshal([]byte(restarted.Identity()), &second); err != nil || second.ConnectionID != first.ConnectionID || second.Generation == first.Generation {
				t.Fatalf("local connection/generation restart identity: %+v, %v", second, err)
			}
			if _, err := restarted.ListLinkedAccounts(first.ConnectionID, first.Generation, "", 10); err == nil {
				t.Fatal("old generation listed restarted account inventory")
			}
		})
	}
}

func TestRuntimeRejectsUnprotectedOrUnsupportedDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connector.db")
	if err := os.WriteFile(path, nil, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := Open("whatsapp", path); err == nil {
		t.Fatal("world-readable connector database accepted")
	}
	if err := os.Chmod(path, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open("unlisted", path); err == nil {
		t.Fatal("unsupported source network accepted")
	}
}

func TestRuntimeRejectsAStoredLoginForAnotherLocalOwner(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connector.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	foreign := id.UserID("@other:telephone.local")
	if err := runtime.bridge.DB.User.Insert(ctx, &database.User{MXID: foreign}); err != nil {
		t.Fatal(err)
	}
	if err := runtime.bridge.DB.UserLogin.Insert(ctx, &database.UserLogin{
		UserMXID: foreign, ID: networkid.UserLoginID("other-source-account"),
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.ListLinkedAccounts(runtime.connectionID, runtime.generation, "", 10); err == nil {
		t.Fatal("foreign local owner row was omitted from inventory error")
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := Open("whatsapp", path); err == nil {
		t.Fatal("foreign local owner login restored")
	}
}
