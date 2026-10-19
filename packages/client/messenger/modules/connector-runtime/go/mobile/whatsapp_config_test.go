package mobile

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow/types"
)

func TestWhatsAppZeroConfigDisplaynamePanics(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Fatal("zero-value WhatsApp config unexpectedly formatted a display name")
		}
	}()

	var config wa.Config
	config.FormatDisplayname(types.JID{}, "", types.ContactInfo{})
}

func TestWhatsAppOpenInitializesApprovedRuntimeConfiguration(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	config := runtime.whatsAppSource.Config
	if config.DisplaynameTemplate != whatsAppDisplaynameTemplate ||
		config.OSName != "Telephone Computer" || config.BrowserName != "unknown" ||
		!config.InitialAutoReconnect {
		t.Fatalf("WhatsApp runtime configuration = %+v", config)
	}

	// Direct chats are titled at read time; ghost rows keep tel: identifiers.
	if runtime.bridge.Config.PrivateChatPortalMeta || !runtime.bridge.Config.PhoneNumbersInProfile {
		t.Fatal("WhatsApp bridge copies names into direct chats or drops phone numbers")
	}
	// Backfill itself is on (a new chat gets its history), the backward queue
	// is not; platform_policy_test.go pins the values.
	if !runtime.bridge.Config.Backfill.Enabled || runtime.bridge.Config.Backfill.Queue.AnyEnabled() {
		t.Fatal("WhatsApp bridge backfill is off, or its backward queue is on")
	}
	history := config.HistorySync
	if history.RequestFullSync || history.FullSyncConfig.DaysLimit != 0 ||
		history.FullSyncConfig.SizeLimit != 0 || history.FullSyncConfig.StorageQuota != 0 ||
		history.MediaRequests.AutoRequestMedia || history.BackwardsOnDemand {
		t.Fatalf("WhatsApp history configuration unexpectedly enabled work: %+v", history)
	}
	if err := config.PostProcess(); err != nil {
		t.Fatalf("configured WhatsApp display-name template was not processed: %v", err)
	}
}

// A ghost's one name is readable, since bridgev2 writes it into mentions:
// the saved name, else the business name, else the push name, else the
// number; never a placeholder or a network suffix (C122).
func TestWhatsAppDisplayNameIsSavedBusinessPushThenNumber(t *testing.T) {
	config := openWhatsAppSourceRuntime(t).whatsAppSource.Config
	phoneUser := types.NewJID("15550100002", types.DefaultUserServer)
	lidUser := types.NewJID("201000000001", types.HiddenUserServer)
	for name, test := range map[string]struct {
		jid     types.JID
		phone   string
		contact types.ContactInfo
		want    string
	}{
		"saved name":      {phoneUser, "+15550100002", types.ContactInfo{BusinessName: "Lychee Studio", PushName: "Aisha", FullName: "Aisha Rahman"}, "Aisha Rahman"},
		"first name":      {phoneUser, "+15550100002", types.ContactInfo{FirstName: "Aisha", PushName: "Ash"}, "Aisha"},
		"business name":   {phoneUser, "+15550100002", types.ContactInfo{BusinessName: "Lychee Studio", PushName: "Aisha"}, "Lychee Studio"},
		"push name":       {lidUser, "", types.ContactInfo{PushName: "Aisha", RedactedPhone: "+1∙∙∙∙∙∙∙∙02"}, "Aisha"},
		"number":          {phoneUser, "+15550100002", types.ContactInfo{RedactedPhone: "+1∙∙∙∙∙∙∙∙02"}, "+15550100002"},
		"number from JID": {phoneUser, "", types.ContactInfo{}, "+15550100002"},
		"nothing known":   {lidUser, "", types.ContactInfo{}, ""},
	} {
		if got := config.FormatDisplayname(test.jid, test.phone, test.contact); got != test.want {
			t.Errorf("%s: display name = %q, want %q", name, got, test.want)
		}
	}
}

func TestWhatsAppConfigPostProcessRejectsInvalidDisplaynameTemplate(t *testing.T) {
	config := wa.Config{DisplaynameTemplate: "{{"}
	if err := config.PostProcess(); err == nil {
		t.Fatal("invalid display-name template was accepted")
	}
}

func TestWhatsAppSavedLoginReopensOfflineWithReconnectAndFreshPairingGuard(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	first, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	login := loadOfflineWhatsAppLogin(t, first, "60000000000")
	firstClient, ok := login.Client.(*wa.WhatsAppClient)
	if !ok || firstClient.Client == nil || !firstClient.Client.InitialAutoReconnect {
		t.Fatalf("offline WhatsApp client did not receive initial reconnect configuration: %T", login.Client)
	}
	if firstClient.Client.IsLoggedIn() || firstClient.Client.IsConnected() {
		t.Fatal("offline fixture unexpectedly has live WhatsApp authentication or transport")
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := reopened.Close(); err != nil {
			t.Errorf("close reopened WhatsApp runtime: %v", err)
		}
	})
	var accounts linkedAccountPage
	encoded, err := reopened.ListLinkedAccounts(reopened.connectionID, reopened.generation, "", 10)
	decodeErr := json.Unmarshal([]byte(encoded), &accounts)
	if err != nil || decodeErr != nil || len(accounts.Accounts) != 1 || accounts.Accounts[0].AccountID != "60000000000" {
		t.Fatalf("saved offline WhatsApp login was not restored: queryErr=%v decodeErr=%t accountCount=%d", err, decodeErr != nil, len(accounts.Accounts))
	}
	restored := reopened.bridge.GetCachedUserLoginByID(login.ID)
	if restored == nil {
		t.Fatal("saved WhatsApp login was absent from the reopened bridge cache")
	}
	restoredClient, ok := restored.Client.(*wa.WhatsAppClient)
	if !ok || restoredClient.Client == nil || !restoredClient.Client.InitialAutoReconnect ||
		restoredClient.Client.IsLoggedIn() || restoredClient.Client.IsConnected() {
		t.Fatalf("reopened WhatsApp client state is not configured and offline: %T", restored.Client)
	}
	if _, err := reopened.StartWhatsAppPhoneLogin(reopened.connectionID, reopened.generation); err == nil || err.Error() != "WhatsApp account relinking requires review" {
		t.Fatalf("fresh pairing did not preserve the saved-account guard: %v", err)
	}
}

func TestWhatsAppConfigUsesPublicConnectorMetadata(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	_, data, _ := runtime.whatsAppSource.GetConfig()
	config, ok := data.(*wa.Config)
	if !ok || config != &runtime.whatsAppSource.Config || config.DisplaynameTemplate != whatsAppDisplaynameTemplate {
		t.Fatalf("WhatsApp connector config metadata = %T", data)
	}
}
