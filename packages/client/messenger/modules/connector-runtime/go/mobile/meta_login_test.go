package mobile

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2"
)

func TestMetaLoginProjectionAllowsOnlyReviewedSteps(t *testing.T) {
	credentials := &bridgev2.LoginStep{
		Type: bridgev2.LoginStepTypeUserInput, StepID: "fi.mau.meta.instagram.credentials",
		Instructions: "Sign in", UserInputParams: &bridgev2.LoginUserInputParams{
			Fields: []bridgev2.LoginInputDataField{
				{ID: "username", Name: "Email or username", Type: bridgev2.LoginInputFieldTypeUsername},
				{ID: "password", Name: "Password", Type: bridgev2.LoginInputFieldTypePassword},
			},
		},
	}
	projected, err := projectMetaStep("instagram", credentials)
	if err != nil || projected.Status != "input_required" || len(projected.Fields) != 2 ||
		projected.Fields[0].Type != "identifier" || projected.Fields[1].Type != "password" {
		t.Fatalf("Instagram credential projection = %+v, %v", projected, err)
	}
	changed := *credentials
	changed.UserInputParams = &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{
		{ID: "username", Name: "Email or username", Type: bridgev2.LoginInputFieldTypeUsername},
		{ID: "password", Name: "Password", Type: bridgev2.LoginInputFieldTypePassword, DefaultValue: "secret"},
	}}
	if _, err := projectMetaStep("instagram", &changed); err == nil {
		t.Fatal("a source-provided password default crossed the display boundary")
	}
	changed = *credentials
	changed.UserInputParams = &bridgev2.LoginUserInputParams{Fields: credentials.UserInputParams.Fields,
		Attachments: []*bridgev2.LoginUserInputAttachment{{}}}
	if _, err := projectMetaStep("instagram", &changed); err == nil {
		t.Fatal("an attachment-bearing source step crossed the display boundary")
	}
	changed = *credentials
	changed.StepID = "fi.mau.meta.instagram.unknown"
	if _, err := projectMetaStep("instagram", &changed); err == nil {
		t.Fatal("an unknown Instagram step was allowed")
	}
	if _, err := projectMetaStep("facebook_messenger", credentials); err == nil {
		t.Fatal("an Instagram step was accepted for Messenger")
	}

	consent := &bridgev2.LoginStep{
		Type: bridgev2.LoginStepTypeUserInput, StepID: "fi.mau.meta.instagram.cookie_consent",
		UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{{
			ID: "cookie_consent", Name: "Instagram cookies", Type: bridgev2.LoginInputFieldTypeSelect,
			Options: []string{"Continue with required cookies only", "Cancel login"},
		}}},
	}
	projected, err = projectMetaStep("instagram", consent)
	if err != nil || projected.Instructions == nil || *projected.Instructions == "" || len(projected.Fields) != 1 || len(projected.Fields[0].Options) != 2 {
		t.Fatalf("Instagram consent projection = %+v, %v", projected, err)
	}
	consent.UserInputParams.Fields[0].Options[0] = "Accept all cookies"
	if _, err := projectMetaStep("instagram", consent); err == nil {
		t.Fatal("an unreviewed cookie-consent choice was allowed")
	}

	messenger := &bridgev2.LoginStep{
		Type: bridgev2.LoginStepTypeUserInput, StepID: "fi.mau.meta.messengerlite.account_selection",
		UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{{
			ID: "account", Name: "Instagram account", Type: bridgev2.LoginInputFieldTypeSelect,
			Options: []string{"Account A", "Account B"},
		}}},
	}
	projected, err = projectMetaStep("facebook_messenger", messenger)
	if err != nil || projected.Fields[0].Label != "Account" || projected.Fields[0].Options[1].ID != "Account B" {
		t.Fatalf("Messenger account projection = %+v, %v", projected, err)
	}
	wait := &bridgev2.LoginStep{
		Type:                 bridgev2.LoginStepTypeDisplayAndWait,
		StepID:               "fi.mau.meta.instagram.caa.afad_wait",
		DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeNothing},
	}
	projected, err = projectMetaStep("instagram", wait)
	if err != nil || projected.Status != "waiting_for_approval" {
		t.Fatalf("approval wait projection = %+v, %v", projected, err)
	}
	wait.DisplayAndWaitParams.Data = "secret"
	if _, err := projectMetaStep("instagram", wait); err == nil {
		t.Fatal("arbitrary approval display data was allowed")
	}
}

// metaEventSink records the Meta step events the native module would emit.
type metaEventSink struct{ steps chan string }

func (sink *metaEventSink) OnLocalChange(network, connectionID, generation string) {}

func (sink *metaEventSink) OnNativeEvent(name, payload string) {
	if name == "onMetaLoginStep" {
		sink.steps <- payload
	}
}

func callMeta(t *testing.T, runtime *Runtime, method string, request map[string]any) (metaLoginStep, error) {
	t.Helper()
	request["network"], request["connectionId"], request["generation"] = runtime.network, runtime.connectionID, runtime.generation
	encoded, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	answer, err := runtime.Call(method, string(encoded))
	if err != nil {
		return metaLoginStep{}, err
	}
	var step metaLoginStep
	if err := json.Unmarshal([]byte(answer), &step); err != nil {
		t.Fatal(err)
	}
	return step, nil
}

// awaitMetaStep reads the attempt's step after each step event until want.
func awaitMetaStep(t *testing.T, runtime *Runtime, sink *metaEventSink, attemptID, want string) metaLoginStep {
	t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		step, err := callMeta(t, runtime, "readMetaLoginStep", map[string]any{"attemptId": attemptID})
		if err != nil {
			t.Fatal(err)
		}
		if step.Status == want {
			return step
		}
		select {
		case payload := <-sink.steps:
			if !strings.Contains(payload, attemptID) {
				t.Fatalf("step event for another attempt: %s", payload)
			}
		case <-timeout:
			t.Fatalf("no %s step; last %+v", want, step)
		}
	}
}

func TestInstagramLoginPromptIsLocalAndSubmissionIsFenced(t *testing.T) {
	path := filepath.Join(t.TempDir(), "instagram.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	sink := &metaEventSink{steps: make(chan string, 64)}
	runtime.SetLocalChangeSink(sink)
	start, err := callMeta(t, runtime, "startMetaLogin", map[string]any{})
	if err != nil || start.Status != "starting" || len(start.Fields) != 0 {
		t.Fatalf("start = %+v, %v", start, err)
	}
	current := awaitMetaStep(t, runtime, sink, start.AttemptID, "input_required")
	if len(current.Fields) != 2 || current.StepToken == nil {
		t.Fatalf("Instagram did not return its local credential prompt: %+v", current)
	}
	submit := func(token string, values []map[string]string) error {
		_, err := callMeta(t, runtime, "submitMetaLoginStep", map[string]any{
			"attemptId": start.AttemptID, "stepToken": token, "fields": values,
		})
		return err
	}
	values := []map[string]string{{"id": "username", "value": "nobody@example.invalid"}, {"id": "password", "value": "not-a-real-password"}}
	if err := submit("stale", values); err == nil {
		t.Fatal("stale step token was accepted")
	}
	if err := submit(*current.StepToken, values[:1]); err == nil {
		t.Fatal("partial credentials were accepted")
	}
	if err := submit(*current.StepToken, []map[string]string{{"id": "username", "value": "one"}, {"id": "username", "value": "two"}}); err == nil {
		t.Fatal("duplicate input fields were accepted")
	}
	cancelled, err := callMeta(t, runtime, "cancelMetaLogin", map[string]any{"attemptId": start.AttemptID})
	if err != nil || cancelled.Status != "cancelling" {
		t.Fatalf("cancel = %+v, %v", cancelled, err)
	}
	awaitMetaStep(t, runtime, sink, start.AttemptID, "cancelled")
}
