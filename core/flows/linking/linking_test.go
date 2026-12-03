package linking_test

import (
	"testing"
	"testing/synctest"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/canon"
)

// user is the account the fake's phone pairs the core to.
const user = "15550000001"

// The core links WhatsApp by pairing code through the generic login steps alone, as the apps' one set of login
// screens will (app.LinkByCode): the flow comes from LoginFlows, the number goes in through SubmitLoginStep, the code
// the phone's owner types comes out of ObserveLogin, and the login ends as the account's new device, under the key
// ObserveSyncStatus and the inbox name it by. Nothing names WhatsApp but the flow's own words.
func TestTheCoreLinksWhatsAppByPairingCodeThroughTheGenericSteps(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhone(user)
		network := whatsapp.New()
		dial := server.MakeWebSettings()
		network.Dial = &dial
		c := core.New(nil, nil, network)
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		done := app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		want := canon.FormatAccountKey(network.Connector.GetName().NetworkID, user)
		if got := done.GetKind().GetComplete().GetAccountKey(); got != want {
			t.Fatalf("the typed code gave %v; want the login complete as the account %s", done, want)
		}
		// The new login connects on its own once linked, as the connector's login does; the core closes once it has.
		synctest.Wait()
	})
}
