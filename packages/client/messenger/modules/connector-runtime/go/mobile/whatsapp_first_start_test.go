package mobile

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

func openEmptyWhatsAppRuntime(t *testing.T) *Runtime {
	t.Helper()
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Error(err)
		}
	})
	return runtime
}

func insertPersistedWhatsAppLogin(t *testing.T, runtime *Runtime, accountID string) {
	t.Helper()
	if _, err := runtime.bridge.GetUserByMXID(context.Background(), localmatrix.OwnerID); err != nil {
		t.Fatal(err)
	}
	if err := runtime.bridge.DB.UserLogin.Insert(context.Background(), &database.UserLogin{
		BridgeID: "telephone-computer-whatsapp", UserMXID: localmatrix.OwnerID,
		ID: networkid.UserLoginID(accountID), RemoteName: "offline evidence",
	}); err != nil {
		t.Fatal(err)
	}
}

func TestWhatsAppFirstStartFreshStoreStartsAndCancelsBeforePairing(t *testing.T) {
	runtime := openEmptyWhatsAppRuntime(t)
	started, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatal(err)
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(started), &status); err != nil || status.Status != "starting" || status.AttemptID == "" {
		t.Fatalf("invalid fresh start: %+v, %v", status, err)
	}
	if err := runtime.CancelWhatsAppPhoneLogin(runtime.connectionID, runtime.generation, status.AttemptID); err != nil {
		t.Fatal(err)
	}
	var hasSourceGhost bool
	if err := runtime.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM ghost WHERE bridge_id='telephone-computer-whatsapp')`).Scan(&hasSourceGhost); err != nil {
		t.Fatal(err)
	}
	if hasSourceGhost {
		t.Fatal("fresh cancelled pairing created a source ghost before phone input")
	}
}

func TestWhatsAppFirstStartRejectsRetainedStoreEvidence(t *testing.T) {
	tests := []struct {
		name string
		seed func(*testing.T, *Runtime)
	}{
		{
			name: "persisted login absent from cache",
			seed: func(t *testing.T, runtime *Runtime) {
				insertPersistedWhatsAppLogin(t, runtime, "account-login")
				if len(runtime.bridge.GetAllCachedUserLogins()) != 0 {
					t.Fatal("fixture login unexpectedly entered the bridge cache")
				}
			},
		},
		{
			name: "bridge portal",
			seed: func(t *testing.T, runtime *Runtime) {
				if err := runtime.bridge.DB.Portal.Insert(context.Background(), &database.Portal{
					PortalKey: networkid.PortalKey{ID: "portal-evidence", Receiver: "account-a"},
				}); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "bridge message",
			seed: func(t *testing.T, runtime *Runtime) {
				// Isolate this evidence row from its normal portal and ghost foreign keys.
				if _, err := runtime.db.Exec(`PRAGMA foreign_keys = OFF`); err != nil {
					t.Fatal(err)
				}
				_, insertErr := runtime.db.Exec(`INSERT INTO message (
					bridge_id,id,part_id,mxid,room_id,room_receiver,sender_id,sender_mxid,
					timestamp,edit_count,metadata
				) VALUES (?,?,?,?,?,?,?,?,?,?,?)`, "telephone-computer-whatsapp", "message-evidence", "",
					"$event-evidence", "portal-evidence", "account-a", "sender-evidence",
					string(localmatrix.OwnerID), time.Now().UnixMilli(), 0, "{}")
				_, restoreErr := runtime.db.Exec(`PRAGMA foreign_keys = ON`)
				if insertErr != nil {
					t.Fatal(insertErr)
				}
				if restoreErr != nil {
					t.Fatal(restoreErr)
				}
			},
		},
		{
			name: "bridge ghost",
			seed: func(t *testing.T, runtime *Runtime) {
				if err := runtime.bridge.DB.Ghost.Insert(context.Background(), &database.Ghost{
					ID: networkid.UserID("ghost-evidence"),
				}); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "retained lineage after login deletion",
			seed: func(t *testing.T, runtime *Runtime) {
				insertPersistedWhatsAppLogin(t, runtime, "account-lineage")
				if _, err := runtime.store.RecordFirstWhatsAppLineage(context.Background(),
					"telephone-computer-whatsapp", "account-lineage", "attempt-lineage"); err != nil {
					t.Fatal(err)
				}
				if err := runtime.bridge.DB.UserLogin.Delete(context.Background(), "account-lineage"); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "WhatsApp local event",
			seed: func(t *testing.T, runtime *Runtime) {
				if _, err := runtime.store.SaveInbound(context.Background(), localmatrix.InboundMessage{
					Network: "whatsapp", AccountID: "account-event", PortalID: "portal-event",
					ReceiverID: "account-event", MessageID: "message-event", SenderID: "peer-event",
					SourceTime: time.Now().UTC(), Text: "offline fixture",
				}); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "WhatsApp local removal",
			seed: func(t *testing.T, runtime *Runtime) {
				message := localmatrix.InboundMessage{
					Network: "whatsapp", AccountID: "account-removal", PortalID: "portal-removal",
					ReceiverID: "account-removal", MessageID: "message-removal", SenderID: "peer-removal",
					SourceTime: time.Now().UTC(), Text: "offline fixture",
				}
				eventID, err := runtime.store.SaveInbound(context.Background(), message)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := runtime.store.SaveRemoval(context.Background(), localmatrix.InboundRemoval{
					Network: message.Network, AccountID: message.AccountID, PortalID: message.PortalID,
					ReceiverID: message.ReceiverID, MessageID: message.MessageID,
					MappedEventID: eventID,
				}); err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "WhatsApp history checkpoint",
			seed: func(t *testing.T, runtime *Runtime) {
				_, err := runtime.db.Exec(`INSERT INTO local_history_checkpoint
					(network,account_id,portal_id,availability,updated_at)
					VALUES ('whatsapp','account-history','portal-history','unknown',?)`, time.Now().UTC().Format(time.RFC3339Nano))
				if err != nil {
					t.Fatal(err)
				}
			},
		},
		{
			name: "WhatsApp send outbox",
			seed: func(t *testing.T, runtime *Runtime) {
				_, err := runtime.store.ClaimSend(context.Background(), localmatrix.SendCommand{
					Network: "whatsapp", AccountID: "account-send", CommandID: "command-send",
					PortalID: "portal-send", Text: "offline fixture",
				}, "transaction-send", "event-send")
				if err != nil {
					t.Fatal(err)
				}
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			runtime := openEmptyWhatsAppRuntime(t)
			tc.seed(t, runtime)
			if _, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation); err == nil || err.Error() != "WhatsApp account relinking requires review" {
				t.Fatalf("retained source evidence was not denied: %v", err)
			}
			runtime.mu.Lock()
			active := runtime.attempt != nil
			runtime.mu.Unlock()
			if active {
				t.Fatal("denied first-start attempt remained active")
			}
		})
	}
}

func TestWhatsAppFirstStartIgnoresOtherNetworkLocalEvents(t *testing.T) {
	runtime := openEmptyWhatsAppRuntime(t)
	if _, err := runtime.store.SaveInbound(context.Background(), localmatrix.InboundMessage{
		Network: "instagram", AccountID: "account-meta", PortalID: "portal-meta",
		ReceiverID: "account-meta", MessageID: "message-meta", SenderID: "peer-meta",
		SourceTime: time.Now().UTC(), Text: "other source fixture",
	}); err != nil {
		t.Fatal(err)
	}
	started, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatalf("other-network local row blocked a fresh WhatsApp start: %v", err)
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(started), &status); err != nil || status.AttemptID == "" {
		t.Fatalf("invalid fresh start after other-network row: %+v, %v", status, err)
	}
	if err := runtime.CancelWhatsAppPhoneLogin(runtime.connectionID, runtime.generation, status.AttemptID); err != nil {
		t.Fatal(err)
	}
}
