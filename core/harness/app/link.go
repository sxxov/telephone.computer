package app

import (
	"context"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// LinkByCode links the account whose number is number through account's generic link steps alone, as the apps' one set
// of link screens will: the flow comes from LinkFlows by the name the caller's network gives it, the number goes in
// through SubmitLinkStep, and the code ObserveLink shows is typed through enter, as the phone's owner types it. It
// returns the step the link completed with. A step other than the one the screen shows next, or a stream that goes on
// after the complete row, fails t.
func LinkByCode(t testing.TB, account corev1.AccountService, flow, number string, enter func(code string) error,
) *corev1.LinkStep {
	t.Helper()
	key := startLinkFlow(t, account, flow, "")
	steps := followLink(t, account, key)
	asked := <-steps
	fields := asked.GetKind().GetUserInput().GetFields()
	if len(fields) != 1 || fields[0].GetType() != corev1.LinkFieldType_LINK_FIELD_TYPE_PHONE_NUMBER {
		t.Fatalf("the link started with %v; want a step asking for the number", asked)
	}
	submitted, err := account.SubmitLinkStep(t.Context(), &corev1.SubmitLinkStepRequest{
		LinkKey: key, StepKey: asked.GetKey(),
		Inputs: []*corev1.LinkInput{{Id: fields[0].GetId(), Value: "+" + number}}})
	if err != nil || submitted.GetAccepted() == nil {
		t.Fatalf("the number gave %v, %v; want it accepted", submitted, err)
	}
	return enterLinkCode(t, steps, enter)
}

// LinkAgainByCode relinks the signed-out account accountKey names through the flow named flow: the connector submits
// the number itself, so the first step is the code, which enter types. It returns the complete step and fails t as
// LinkByCode does.
func LinkAgainByCode(t testing.TB, account corev1.AccountService, flow, accountKey string,
	enter func(code string) error,
) *corev1.LinkStep {
	t.Helper()
	return enterLinkCode(t, followLink(t, account, startLinkFlow(t, account, flow, accountKey)), enter)
}

// LinkAgainUntilRefused starts relinking the account accountKey names through the flow named flow, and returns the
// message of the Failed row the link ends on, as the screen shows a relink the core refuses. A link that shows any
// other row, or whose stream goes on after the Failed row, fails t.
func LinkAgainUntilRefused(t testing.TB, account corev1.AccountService, flow, accountKey string) string {
	t.Helper()
	steps := followLink(t, account, startLinkFlow(t, account, flow, accountKey))
	ended := <-steps
	refused := ended.GetKind().GetFailed()
	if refused == nil {
		t.Fatalf("the relink showed %v; want it refused", ended)
	}
	if _, open := <-steps; open {
		t.Error("ObserveLink went on after the Failed row")
	}
	return refused.GetMessage()
}

// startLinkFlow starts a link on the flow LinkFlows names flow, relinking the account relink names ("" for a new
// account), and returns the link's key.
func startLinkFlow(t testing.TB, account corev1.AccountService, flow, relink string) string {
	flows, err := account.LinkFlows(t.Context(), &corev1.LinkFlowsRequest{})
	if err != nil {
		t.Fatal(err)
	}
	var key string
	for _, f := range flows.GetFlows() {
		if f.GetName() == flow {
			key = f.GetKey()
		}
	}
	started, err := account.StartLink(t.Context(), &corev1.StartLinkRequest{FlowKey: key, RelinkAccountKey: relink})
	if err != nil {
		t.Fatalf("StartLink of %q from %v: %v", flow, flows, err)
	}
	return started.GetLinkKey()
}

// enterLinkCode types the code the link's next row shows through enter, and returns the complete row that follows.
func enterLinkCode(t testing.TB, steps <-chan *corev1.LinkStep, enter func(code string) error) *corev1.LinkStep {
	code := <-steps
	shows := code.GetKind().GetDisplayAndWait()
	if shows.GetDisplay() != corev1.LinkDisplay_LINK_DISPLAY_CODE || shows.GetData() == "" {
		t.Fatalf("the link showed %v; want a code to show", code)
	}
	if err := enter(shows.GetData()); err != nil {
		t.Fatal(err)
	}
	done := <-steps
	if done.GetKind().GetComplete() == nil {
		t.Fatalf("the typed code gave %v; want the link complete", done)
	}
	if _, open := <-steps; open {
		t.Error("ObserveLink went on after the complete row")
	}
	return done
}

// followLink streams each row the link's screen shows, as ObserveLink's updates leave it, and closes once the stream
// ends; a stream that ends in an error fails t.
func followLink(t testing.TB, account corev1.AccountService, key string) <-chan *corev1.LinkStep {
	steps := make(chan *corev1.LinkStep, 8)
	go func() {
		defer close(steps)
		err := account.ObserveLink(context.Background(), &corev1.ObserveLinkRequest{LinkKey: key},
			func(update *corev1.ObserveLinkResponse) error {
				// The link shows one row at a time, so each update's last row is what the screen shows.
				if rows := update.GetRows(); len(rows) > 0 {
					steps <- rows[len(rows)-1]
				}
				return nil
			})
		if err != nil {
			t.Errorf("ObserveLink ended with %v", err)
		}
	}()
	return steps
}
