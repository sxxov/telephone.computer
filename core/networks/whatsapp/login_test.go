package whatsapp_test

import (
	"context"
	"testing"
	"testing/synctest"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/core"
	"telephone.computer/core/networks/whatsapp/whatsapptest"
	"telephone.computer/shared/chatkey"
)

// The core links WhatsApp by pairing code through the generic login steps alone, as the apps' one set of login
// screens will: the flow comes from LoginFlows, the number goes in through SubmitLoginStep, the code the phone's owner
// types comes out of ObserveLogin, and the login ends as the account's new device, under the key ObserveSyncStatus
// and the inbox name it by. Nothing names WhatsApp but the flow's own words.
func TestTheCoreLinksWhatsAppByPairingCodeThroughTheGenericSteps(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := whatsapptest.New(t)
		phone := server.Phone(user)
		network := &connector.WhatsAppConnector{}
		if err := yaml.Unmarshal([]byte(connector.ExampleConfig), &network.Config); err != nil {
			t.Fatal(err)
		}
		dial := server.Settings()
		c := core.New(nil, nil, &core.Network{Connector: network, Dial: &dial, Config: &bridgeconfig.BridgeConfig{
			CommandPrefix: "!wa", Permissions: bridgeconfig.PermissionConfig{
				string(bridge.UserID): &bridgeconfig.Permissions{SendEvents: true, Login: true}}}})
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		flows, err := c.LoginFlows(t.Context(), &corev1.LoginFlowsRequest{})
		if err != nil {
			t.Fatal(err)
		}
		var flow string
		for _, f := range flows.GetFlows() {
			if f.GetName() == "Pairing code" {
				flow = f.GetKey()
			}
		}
		started, err := c.StartLogin(t.Context(), &corev1.StartLoginRequest{FlowKey: flow})
		if err != nil {
			t.Fatalf("StartLogin of %q from %v: %v", flow, flows, err)
		}
		steps := follow(c, started.LoginKey)

		asked := <-steps
		fields := asked.GetKind().GetUserInput().GetFields()
		if len(fields) != 1 || fields[0].GetType() != corev1.LoginFieldType_LOGIN_FIELD_TYPE_PHONE_NUMBER {
			t.Fatalf("the login started with %v; want a step asking for the number", asked)
		}
		submitted, err := c.SubmitLoginStep(t.Context(), &corev1.SubmitLoginStepRequest{LoginKey: started.LoginKey,
			StepKey: asked.GetKey(), Inputs: []*corev1.LoginInput{{Id: fields[0].GetId(), Value: "+" + user}}})
		if err != nil || submitted.GetAccepted() == nil {
			t.Fatalf("the number gave %v, %v; want it accepted", submitted, err)
		}

		code := <-steps
		shows := code.GetKind().GetDisplayAndWait()
		if shows.GetDisplay() != corev1.LoginDisplay_LOGIN_DISPLAY_CODE || shows.GetData() == "" {
			t.Fatalf("the number gave %v; want a code to show", code)
		}
		if err := phone.EnterCode(shows.GetData()); err != nil {
			t.Fatal(err)
		}

		done := <-steps
		want := chatkey.AccountKey(network.GetName().NetworkID, user)
		if got := done.GetKind().GetComplete().GetAccountKey(); got != want {
			t.Fatalf("the typed code gave %v; want the login complete as the account", done)
		}
		if _, open := <-steps; open {
			t.Error("ObserveLogin went on after the complete row")
		}
		// The new login connects on its own once linked, as the connector's login does; the core closes once it has.
		synctest.Wait()
	})
}

// follow streams each row the login's screen shows, as ObserveLogin's updates leave it, and closes once the stream
// ends.
func follow(c *core.Core, key string) <-chan *corev1.LoginStep {
	steps := make(chan *corev1.LoginStep, 8)
	go func() {
		defer close(steps)
		_ = c.ObserveLogin(context.Background(), &corev1.ObserveLoginRequest{LoginKey: key},
			func(update *corev1.ObserveLoginResponse) error {
				// The login shows one row at a time, so each update's last row is what the screen shows.
				if rows := update.GetRows(); len(rows) > 0 {
					steps <- rows[len(rows)-1]
				}
				return nil
			})
	}()
	return steps
}
