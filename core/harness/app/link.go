package app

import (
	"context"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/phone"
)

// LinkByCode links handset's account, whose number is number, through account's generic login steps alone, as the
// apps' one set of login screens will: the flow named "Pairing code" comes from LoginFlows, the number goes in through
// SubmitLoginStep, and the code ObserveLogin shows is typed into handset. It returns the step the login completed
// with. A step other than the one the screen shows next, or a stream that goes on after the complete row, fails t.
func LinkByCode(t testing.TB, account corev1.AccountService, handset *phone.Phone, number string) *corev1.LoginStep {
	t.Helper()
	ctx := t.Context()
	flows, err := account.LoginFlows(ctx, &corev1.LoginFlowsRequest{})
	if err != nil {
		t.Fatal(err)
	}
	var flow string
	for _, f := range flows.GetFlows() {
		if f.GetName() == "Pairing code" {
			flow = f.GetKey()
		}
	}
	started, err := account.StartLogin(ctx, &corev1.StartLoginRequest{FlowKey: flow})
	if err != nil {
		t.Fatalf("StartLogin of %q from %v: %v", flow, flows, err)
	}
	steps := followLogin(t, account, started.GetLoginKey())

	asked := <-steps
	fields := asked.GetKind().GetUserInput().GetFields()
	if len(fields) != 1 || fields[0].GetType() != corev1.LoginFieldType_LOGIN_FIELD_TYPE_PHONE_NUMBER {
		t.Fatalf("the login started with %v; want a step asking for the number", asked)
	}
	submitted, err := account.SubmitLoginStep(ctx, &corev1.SubmitLoginStepRequest{
		LoginKey: started.GetLoginKey(), StepKey: asked.GetKey(),
		Inputs: []*corev1.LoginInput{{Id: fields[0].GetId(), Value: "+" + number}}})
	if err != nil || submitted.GetAccepted() == nil {
		t.Fatalf("the number gave %v, %v; want it accepted", submitted, err)
	}

	code := <-steps
	shows := code.GetKind().GetDisplayAndWait()
	if shows.GetDisplay() != corev1.LoginDisplay_LOGIN_DISPLAY_CODE || shows.GetData() == "" {
		t.Fatalf("the number gave %v; want a code to show", code)
	}
	if err := handset.EnterPairingCode(shows.GetData()); err != nil {
		t.Fatal(err)
	}

	done := <-steps
	if done.GetKind().GetComplete() == nil {
		t.Fatalf("the typed code gave %v; want the login complete", done)
	}
	if _, open := <-steps; open {
		t.Error("ObserveLogin went on after the complete row")
	}
	return done
}

// followLogin streams each row the login's screen shows, as ObserveLogin's updates leave it, and closes once the
// stream ends; a stream that ends in an error fails t.
func followLogin(t testing.TB, account corev1.AccountService, key string) <-chan *corev1.LoginStep {
	steps := make(chan *corev1.LoginStep, 8)
	go func() {
		defer close(steps)
		err := account.ObserveLogin(context.Background(), &corev1.ObserveLoginRequest{LoginKey: key},
			func(update *corev1.ObserveLoginResponse) error {
				// The login shows one row at a time, so each update's last row is what the screen shows.
				if rows := update.GetRows(); len(rows) > 0 {
					steps <- rows[len(rows)-1]
				}
				return nil
			})
		if err != nil {
			t.Errorf("ObserveLogin ended with %v", err)
		}
	}()
	return steps
}
