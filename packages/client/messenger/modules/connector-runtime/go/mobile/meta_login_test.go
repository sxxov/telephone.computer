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
	if err != nil || projected.Instructions == "" || len(projected.Fields) != 1 || len(projected.Fields[0].Options) != 2 {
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
	startJSON, err := runtime.StartMetaLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatal(err)
	}
	var start metaLoginStatus
	if err := json.Unmarshal([]byte(startJSON), &start); err != nil || start.Status != "starting" {
		t.Fatalf("start = %+v, %v", start, err)
	}
	var current metaLoginStatus
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		stepJSON, readErr := runtime.ReadMetaLoginStep(runtime.connectionID, runtime.generation, start.AttemptID)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if err := json.Unmarshal([]byte(stepJSON), &current); err != nil {
			t.Fatal(err)
		}
		if current.Status == "input_required" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if current.Status != "input_required" || len(current.Fields) != 2 || current.StepToken == "" {
		t.Fatalf("Instagram did not return its local credential prompt: %+v", current)
	}
	if strings.Contains(startJSON, "password") {
		t.Fatal("start status contained a password field")
	}
	makeSubmission := func(token string, values []map[string]string) string {
		encoded, err := json.Marshal(map[string]any{
			"version": 1, "connectionId": runtime.connectionID, "generation": runtime.generation,
			"network": "instagram", "attemptId": start.AttemptID, "stepToken": token,
			"fields": values,
		})
		if err != nil {
			t.Fatal(err)
		}
		return string(encoded)
	}
	values := []map[string]string{{"id": "username", "value": "nobody@example.invalid"}, {"id": "password", "value": "not-a-real-password"}}
	if err := runtime.SubmitMetaLoginStep(makeSubmission("stale", values)); err == nil {
		t.Fatal("stale step token was accepted")
	}
	if err := runtime.SubmitMetaLoginStep(makeSubmission(current.StepToken, values[:1])); err == nil {
		t.Fatal("partial credentials were accepted")
	}
	if err := runtime.SubmitMetaLoginStep(makeSubmission(current.StepToken,
		[]map[string]string{{"id": "username", "value": "one"}, {"id": "username", "value": "two"}})); err == nil {
		t.Fatal("duplicate input fields were accepted")
	}
	statusJSON, err := runtime.CancelMetaLogin(runtime.connectionID, runtime.generation, start.AttemptID)
	if err != nil || !strings.Contains(statusJSON, `"status":"cancelling"`) {
		t.Fatalf("cancel = %s, %v", statusJSON, err)
	}
	for time.Now().Before(deadline) {
		stepJSON, readErr := runtime.ReadMetaLoginStep(runtime.connectionID, runtime.generation, start.AttemptID)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if strings.Contains(stepJSON, `"status":"cancelled"`) {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("cancel did not reach a reconciled terminal state")
}
