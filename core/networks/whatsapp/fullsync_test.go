package whatsapp_test

import (
	"testing"
	"testing/synctest"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/phone"
)

// Account-wide full sync is a link-time option, since WhatsApp fixes it at pairing (RFC §5.3): each of upstream's
// link flows comes again with it, and only a link by one of those asks the phone for it, in the registration its
// pairing sends as it connects. The cases run in order, a link each, which the user cancels once the phone has the
// registration, when the link shows its code: a link by upstream's flow after one with full sync asks for none, so
// the choice is each link's own.
func TestOnlyAFullHistoryFlowAsksThePhoneForFullSync(t *testing.T) {
	for _, test := range []struct {
		flow string
		want bool // whether the pairing asks for full sync
	}{
		{flow: connector.LoginFlowIDPhone},
		{flow: connector.LoginFlowIDPhone + "-full-sync", want: true},
		{flow: connector.LoginFlowIDPhone},
		{flow: connector.LoginFlowIDQR + "-full-sync", want: true},
		{flow: connector.LoginFlowIDQR},
	} {
		t.Run(test.flow, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				handset := server.AddPhone(user)
				started := startBridge(t, server)
				u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
				if err != nil {
					t.Fatal(err)
				}
				offered := map[string]bool{}
				for _, flow := range started.br.Network.GetLoginFlows() {
					offered[flow.ID] = true
				}
				if !offered[test.flow] {
					t.Fatalf("the connector offers no flow %q; it offers %v", test.flow, offered)
				}
				process, err := started.br.Network.CreateLogin(t.Context(), u, test.flow)
				if err != nil {
					t.Fatal(err)
				}
				defer process.Cancel()
				step, err := process.Start(t.Context())
				if err == nil && step.Type == bridgev2.LoginStepTypeUserInput {
					step, err = process.(bridgev2.LoginProcessUserInput).SubmitUserInput(t.Context(),
						map[string]string{step.UserInputParams.Fields[0].ID: "+" + user})
				}
				if err != nil || step.Type != bridgev2.LoginStepTypeDisplayAndWait {
					t.Fatalf("the link gave %+v, %v; want a code to show", step, err)
				}
				asked, err := handset.ReadPairingRequest()
				if err != nil || asked == nil {
					t.Fatalf("the phone was asked %v, %v; want the pairing's registration", asked, err)
				}
				if got := asked.GetRequireFullSync(); got != test.want {
					t.Errorf("the pairing asked for full sync: %t; want %t", got, test.want)
				}
			})
		})
	}
}

// Two links live together, as the core keeps one per flow: one by upstream's phone flow, then one by its full-history
// flow, both waiting on the number. Each pairing asks for its own link's choice, whichever was created last: the
// plain one's for no full sync, then the full-history one's for it.
func TestEachOfTwoLinksTogetherAsksThePhoneForItsOwnChoice(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhone(user)
		started := startBridge(t, server)
		u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		var processes []bridgev2.LoginProcessUserInput
		for _, flow := range []string{connector.LoginFlowIDPhone, connector.LoginFlowIDPhone + "-full-sync"} {
			process, err := started.br.Network.CreateLogin(t.Context(), u, flow)
			if err != nil {
				t.Fatal(err)
			}
			defer process.Cancel()
			if step, err := process.Start(t.Context()); err != nil || step.Type != bridgev2.LoginStepTypeUserInput {
				t.Fatalf("the %s link gave %+v, %v; want the number step", flow, step, err)
			}
			processes = append(processes, process.(bridgev2.LoginProcessUserInput))
		}
		for i, want := range []bool{false, true} {
			step, err := processes[i].SubmitUserInput(t.Context(), map[string]string{"phone_number": "+" + user})
			if err != nil || step.Type != bridgev2.LoginStepTypeDisplayAndWait {
				t.Fatalf("link %d gave %+v, %v; want a code to show", i, step, err)
			}
			asked, err := handset.ReadPairingRequest()
			if err != nil || asked == nil {
				t.Fatalf("the phone was asked %v, %v; want link %d's registration", asked, err, i)
			}
			if got := asked.GetRequireFullSync(); got != want {
				t.Errorf("link %d's pairing asked for full sync: %t; want %t", i, got, want)
			}
		}
	})
}
