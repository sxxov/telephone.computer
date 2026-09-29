package mobile

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/connector-runtime/localmatrix"
)

const maxMetaSubmissionBytes = 12_000

type metaLoginOption struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type metaLoginField struct {
	ID      string            `json:"id"`
	Type    string            `json:"type"`
	Label   string            `json:"label"`
	Options []metaLoginOption `json:"options,omitempty"`
}

type metaLoginStatus struct {
	Version      int              `json:"version"`
	ConnectionID string           `json:"connectionId"`
	Generation   string           `json:"generation"`
	Network      string           `json:"network"`
	AttemptID    string           `json:"attemptId"`
	Status       string           `json:"status"`
	StepToken    string           `json:"stepToken,omitempty"`
	Instructions string           `json:"instructions,omitempty"`
	Fields       []metaLoginField `json:"fields,omitempty"`
	CanGoBack    *bool            `json:"canGoBack,omitempty"`
	AccountID    string           `json:"accountId,omitempty"`
	Code         string           `json:"code,omitempty"`
}

type metaLoginAttempt struct {
	id           string
	cancel       context.CancelFunc
	done         chan struct{}
	input        chan map[string]string
	latest       metaLoginStatus
	currentStep  *bridgev2.LoginStep
	currentToken string
	inputUsed    bool
}

type metaLoginSubmission struct {
	Version      int    `json:"version"`
	ConnectionID string `json:"connectionId"`
	Generation   string `json:"generation"`
	Network      string `json:"network"`
	AttemptID    string `json:"attemptId"`
	StepToken    string `json:"stepToken"`
	Fields       []struct {
		ID    string `json:"id"`
		Value string `json:"value"`
	} `json:"fields"`
}

type metaFieldSpec struct {
	id           string
	upstreamType bridgev2.LoginInputFieldType
	displayType  string
}

func metaFlowID(network string) string {
	switch network {
	case "instagram":
		return "instagram-password"
	case "facebook_messenger":
		return "messenger-lite"
	default:
		return ""
	}
}

func metaFieldSpecs(network, stepID string) []metaFieldSpec {
	const ig = "fi.mau.meta.instagram."
	const messenger = "fi.mau.meta.messengerlite."
	identifier := metaFieldSpec{"username", bridgev2.LoginInputFieldTypeUsername, "identifier"}
	password := metaFieldSpec{"password", bridgev2.LoginInputFieldTypePassword, "password"}
	if network == "instagram" {
		switch stepID {
		case ig + "credentials":
			return []metaFieldSpec{identifier, password}
		case ig + "cookie_consent":
			return []metaFieldSpec{{"cookie_consent", bridgev2.LoginInputFieldTypeSelect, "select"}}
		case ig + "web_two_factor":
			return []metaFieldSpec{{"verification_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case ig + "caa.password":
			return []metaFieldSpec{password}
		case ig + "caa.otp_code":
			return []metaFieldSpec{{"otp_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case ig + "caa.backup_code":
			return []metaFieldSpec{{"backup_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case ig + "caa.totp":
			return []metaFieldSpec{{"totp_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case ig + "caa.sms":
			return []metaFieldSpec{{"sms_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case ig + "caa.whatsapp":
			return []metaFieldSpec{{"whatsapp_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		}
	}
	if network == "facebook_messenger" {
		switch stepID {
		case messenger + "email_password":
			return []metaFieldSpec{identifier, password}
		case messenger + "password":
			return []metaFieldSpec{password}
		case messenger + "account_selection":
			return []metaFieldSpec{{"account", bridgev2.LoginInputFieldTypeSelect, "select"}}
		case messenger + "mfa_type":
			return []metaFieldSpec{{"mfatype", bridgev2.LoginInputFieldTypeSelect, "select"}}
		case messenger + "choose_contact_point":
			return []metaFieldSpec{{"contact_point", bridgev2.LoginInputFieldTypeSelect, "select"}}
		case messenger + "otp_code":
			return []metaFieldSpec{{"otp_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case messenger + "backup_code":
			return []metaFieldSpec{{"backup_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case messenger + "totp":
			return []metaFieldSpec{{"totp_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case messenger + "sms":
			return []metaFieldSpec{{"sms_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		case messenger + "whatsapp":
			return []metaFieldSpec{{"whatsapp_code", bridgev2.LoginInputFieldType2FACode, "verification_code"}}
		}
	}
	return nil
}

func validMetaDisplay(value string, max int) bool {
	return len(value) > 0 && len(value) <= max
}

func projectMetaStep(network string, step *bridgev2.LoginStep) (metaLoginStatus, error) {
	if step == nil {
		return metaLoginStatus{}, errors.New("source login returned no step")
	}
	if step.Type == bridgev2.LoginStepTypeDisplayAndWait {
		allowed := network == "instagram" && step.StepID == "fi.mau.meta.instagram.caa.afad_wait" ||
			network == "facebook_messenger" && step.StepID == "fi.mau.meta.messengerlite.afad_wait"
		if !allowed || step.DisplayAndWaitParams == nil || step.DisplayAndWaitParams.Type != bridgev2.LoginDisplayTypeNothing ||
			step.DisplayAndWaitParams.Data != "" || step.DisplayAndWaitParams.ImageURL != "" ||
			step.UserInputParams != nil || step.CookiesParams != nil || step.ClientHTTPParams != nil || step.WebAuthnParams != nil || step.CompleteParams != nil {
			return metaLoginStatus{}, errors.New("unsupported Meta approval step")
		}
		return metaLoginStatus{Status: "waiting_for_approval"}, nil
	}
	if step.Type != bridgev2.LoginStepTypeUserInput || step.UserInputParams == nil ||
		len(step.UserInputParams.Attachments) != 0 || step.CookiesParams != nil ||
		step.ClientHTTPParams != nil || step.WebAuthnParams != nil || step.DisplayAndWaitParams != nil || step.CompleteParams != nil ||
		len(step.Instructions) > 512 {
		return metaLoginStatus{}, errors.New("unsupported Meta input step")
	}
	specs := metaFieldSpecs(network, step.StepID)
	if len(specs) == 0 || len(specs) != len(step.UserInputParams.Fields) || len(specs) > 4 {
		return metaLoginStatus{}, errors.New("unknown Meta input step")
	}
	fields := make([]metaLoginField, 0, len(specs))
	for index, expected := range specs {
		field := step.UserInputParams.Fields[index]
		if field.ID != expected.id || field.Type != expected.upstreamType || !validMetaDisplay(field.Name, 128) ||
			field.DefaultValue != "" || field.Pattern != "" || field.MinLength < 0 || field.MaxLength > 2048 {
			return metaLoginStatus{}, errors.New("Meta input field differs from reviewed shape")
		}
		label := field.Name
		if step.StepID == "fi.mau.meta.messengerlite.account_selection" {
			label = "Account"
		}
		projection := metaLoginField{ID: field.ID, Type: expected.displayType, Label: label}
		if expected.displayType == "select" {
			if len(field.Options) == 0 || len(field.Options) > 20 {
				return metaLoginStatus{}, errors.New("Meta choice count exceeds bound")
			}
			seen := make(map[string]struct{}, len(field.Options))
			for _, option := range field.Options {
				if !validMetaDisplay(option, 128) {
					return metaLoginStatus{}, errors.New("Meta choice label exceeds bound")
				}
				if _, duplicate := seen[option]; duplicate {
					return metaLoginStatus{}, errors.New("Meta choice is ambiguous")
				}
				seen[option] = struct{}{}
				projection.Options = append(projection.Options, metaLoginOption{ID: option, Label: option})
			}
			if step.StepID == "fi.mau.meta.instagram.cookie_consent" &&
				(len(field.Options) != 2 || field.Options[0] != "Continue with required cookies only" || field.Options[1] != "Cancel login") {
				return metaLoginStatus{}, errors.New("Instagram consent choices differ from reviewed shape")
			}
		} else if len(field.Options) != 0 {
			return metaLoginStatus{}, errors.New("unexpected options on Meta text field")
		}
		fields = append(fields, projection)
	}
	noBack := false
	instructions := step.Instructions
	if instructions == "" {
		instructions = "Enter the requested account details"
	}
	return metaLoginStatus{
		Status: "input_required", Instructions: instructions,
		Fields: fields, CanGoBack: &noBack,
	}, nil
}

func (runtime *Runtime) metaStatus(attempt *metaLoginAttempt, status metaLoginStatus) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || runtime.metaAttempt != attempt {
		return
	}
	if attempt.latest.Status == "cancelling" && status.Status != "cancelled" && status.Status != "linked" {
		return
	}
	status.Version = 1
	status.ConnectionID = runtime.connectionID
	status.Generation = runtime.generation
	status.Network = runtime.network
	status.AttemptID = attempt.id
	attempt.latest = status
}

func (runtime *Runtime) verifiedMetaAccount(ctx context.Context) string {
	logins, err := runtime.bridge.DB.UserLogin.GetAllForUser(ctx, localmatrix.OwnerID)
	if err != nil || len(logins) != 1 {
		return ""
	}
	login := runtime.bridge.GetCachedUserLoginByID(logins[0].ID)
	if login == nil || login.ID != logins[0].ID || login.Bridge != runtime.bridge ||
		login.BridgeID != networkid.BridgeID("telephone-"+runtime.network) ||
		login.UserMXID != localmatrix.OwnerID || login.User == nil ||
		login.User.MXID != localmatrix.OwnerID || login.Client == nil {
		return ""
	}
	return string(login.ID)
}

func (runtime *Runtime) runMetaLogin(ctx context.Context, attempt *metaLoginAttempt) {
	var process bridgev2.LoginProcess
	failureCode := "source_login_failed"
	var expectedAccount string
	defer func() {
		if process != nil {
			process.Cancel()
		}
		accountID := runtime.verifiedMetaAccount(context.Background())
		switch {
		case accountID != "" && (expectedAccount == "" || accountID == expectedAccount):
			runtime.metaStatus(attempt, metaLoginStatus{Status: "linked", AccountID: accountID})
		case ctx.Err() != nil:
			runtime.metaStatus(attempt, metaLoginStatus{Status: "cancelled"})
		default:
			runtime.metaStatus(attempt, metaLoginStatus{Status: "failed", Code: failureCode})
		}
		runtime.mu.Lock()
		attempt.currentStep = nil
		attempt.currentToken = ""
		runtime.mu.Unlock()
		close(attempt.done)
	}()
	owner, err := runtime.bridge.GetUserByMXID(ctx, localmatrix.OwnerID)
	if err != nil || owner == nil || !owner.Permissions.Login {
		return
	}
	process, err = runtime.bridge.Network.CreateLogin(ctx, owner, metaFlowID(runtime.network))
	if err != nil || process == nil {
		return
	}
	inputter, ok := process.(bridgev2.LoginProcessUserInput)
	if !ok {
		failureCode = "unsupported_auth_step"
		return
	}
	step, err := process.Start(ctx)
	for err == nil && ctx.Err() == nil {
		if step == nil {
			failureCode = "unsupported_auth_step"
			return
		}
		if step.Type == bridgev2.LoginStepTypeComplete {
			if step.CompleteParams == nil || step.CompleteParams.UserLogin == nil ||
				step.CompleteParams.UserLoginID == "" || step.CompleteParams.UserLogin.User == nil ||
				step.CompleteParams.UserLogin.User.MXID != localmatrix.OwnerID ||
				step.CompleteParams.UserLogin.Client == nil {
				return
			}
			expectedAccount = string(step.CompleteParams.UserLoginID)
			return
		}
		projected, projectErr := projectMetaStep(runtime.network, step)
		if projectErr != nil {
			failureCode = "unsupported_auth_step"
			return
		}
		if projected.Status == "waiting_for_approval" {
			waiter, canWait := process.(bridgev2.LoginProcessDisplayAndWait)
			if !canWait {
				failureCode = "unsupported_auth_step"
				return
			}
			runtime.metaStatus(attempt, projected)
			step, err = waiter.Wait(ctx)
			continue
		}
		token := make([]byte, 24)
		if _, err = rand.Read(token); err != nil {
			return
		}
		projected.StepToken = hex.EncodeToString(token)
		runtime.mu.Lock()
		if runtime.closed || runtime.metaAttempt != attempt || ctx.Err() != nil {
			runtime.mu.Unlock()
			return
		}
		attempt.currentStep = step
		attempt.currentToken = projected.StepToken
		attempt.inputUsed = false
		runtime.mu.Unlock()
		runtime.metaStatus(attempt, projected)
		select {
		case <-ctx.Done():
			return
		case values := <-attempt.input:
			step, err = inputter.SubmitUserInput(ctx, values)
			for key := range values {
				delete(values, key)
			}
		}
	}
	if err != nil && ctx.Err() == nil {
		var response bridgev2.RespError
		if errors.As(err, &response) {
			if response.StatusCode == 429 {
				failureCode = "rate_limited"
			}
		}
	}
}

func (runtime *Runtime) StartMetaLogin(connectionID, generation string) (string, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || metaFlowID(runtime.network) == "" ||
		connectionID != runtime.connectionID || generation != runtime.generation {
		return "", errors.New("stale or foreign Meta connector handle")
	}
	if runtime.metaAttempt != nil {
		select {
		case <-runtime.metaAttempt.done:
		default:
			return "", errors.New("Meta login attempt is already active")
		}
	}
	persisted, err := runtime.bridge.DB.UserLogin.GetAllForUser(context.Background(), localmatrix.OwnerID)
	if err != nil {
		return "", fmt.Errorf("read existing Meta account before login: %w", err)
	}
	if len(persisted) != 0 || len(runtime.bridge.GetAllCachedUserLogins()) != 0 {
		return "", errors.New("Meta account relinking requires review")
	}
	id := make([]byte, 24)
	if _, err = rand.Read(id); err != nil {
		return "", err
	}
	status := metaLoginStatus{
		Version: 1, ConnectionID: runtime.connectionID, Generation: runtime.generation,
		Network: runtime.network, AttemptID: hex.EncodeToString(id), Status: "starting",
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithCancel(context.Background())
	attempt := &metaLoginAttempt{
		id: status.AttemptID, cancel: cancel, done: make(chan struct{}),
		input: make(chan map[string]string, 1), latest: status,
	}
	runtime.metaAttempt = attempt
	go runtime.runMetaLogin(ctx, attempt)
	return string(encoded), nil
}

func (runtime *Runtime) ReadMetaLoginStep(connectionID, generation, attemptID string) (string, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || metaFlowID(runtime.network) == "" ||
		connectionID != runtime.connectionID || generation != runtime.generation ||
		runtime.metaAttempt == nil || runtime.metaAttempt.id != attemptID {
		return "", errors.New("stale or foreign Meta login attempt")
	}
	encoded, err := json.Marshal(runtime.metaAttempt.latest)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

func (runtime *Runtime) SubmitMetaLoginStep(encoded string) error {
	if len(encoded) == 0 || len(encoded) > maxMetaSubmissionBytes {
		return errors.New("Meta login submission exceeds bound")
	}
	decoder := json.NewDecoder(bytes.NewBufferString(encoded))
	decoder.DisallowUnknownFields()
	var submission metaLoginSubmission
	if err := decoder.Decode(&submission); err != nil {
		return fmt.Errorf("invalid Meta login submission: %w", err)
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return errors.New("Meta login submission contains trailing data")
	}
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || submission.Version != 1 || submission.Network != runtime.network ||
		submission.ConnectionID != runtime.connectionID || submission.Generation != runtime.generation ||
		runtime.metaAttempt == nil || runtime.metaAttempt.id != submission.AttemptID {
		return errors.New("stale or foreign Meta login submission")
	}
	attempt := runtime.metaAttempt
	if attempt.latest.Status != "input_required" || attempt.currentStep == nil ||
		attempt.currentToken != submission.StepToken || attempt.inputUsed {
		return errors.New("Meta login is not awaiting this step")
	}
	if len(submission.Fields) != len(attempt.latest.Fields) || len(submission.Fields) > 4 {
		return errors.New("Meta login input field count differs from current step")
	}
	values := make(map[string]string, len(submission.Fields))
	for _, field := range submission.Fields {
		if len(field.Value) == 0 || len(field.Value) > 2048 {
			return errors.New("Meta login input value exceeds bound")
		}
		if _, duplicate := values[field.ID]; duplicate {
			return errors.New("Meta login input field is duplicated")
		}
		var current *metaLoginField
		for index := range attempt.latest.Fields {
			if attempt.latest.Fields[index].ID == field.ID {
				current = &attempt.latest.Fields[index]
				break
			}
		}
		if current == nil {
			return errors.New("Meta login input field is not current")
		}
		var sourceField *bridgev2.LoginInputDataField
		for index := range attempt.currentStep.UserInputParams.Fields {
			if attempt.currentStep.UserInputParams.Fields[index].ID == field.ID {
				sourceField = &attempt.currentStep.UserInputParams.Fields[index]
				break
			}
		}
		if sourceField == nil ||
			(sourceField.MinLength > 0 && len(field.Value) < sourceField.MinLength) ||
			(sourceField.MaxLength > 0 && len(field.Value) > sourceField.MaxLength) {
			return errors.New("Meta login input violates source field bounds")
		}
		if sourceField.Validate != nil {
			validated, err := sourceField.Validate(field.Value)
			if err != nil || validated != field.Value {
				return errors.New("Meta login input fails source validation")
			}
		}
		if current.Type == "select" {
			allowed := false
			for _, option := range current.Options {
				if option.ID == field.Value {
					allowed = true
					break
				}
			}
			if !allowed {
				return errors.New("Meta login choice is not current")
			}
		}
		values[field.ID] = field.Value
	}
	attempt.inputUsed = true
	attempt.currentStep = nil
	attempt.currentToken = ""
	attempt.latest = metaLoginStatus{
		Version: 1, ConnectionID: runtime.connectionID, Generation: runtime.generation,
		Network: runtime.network, AttemptID: attempt.id, Status: "starting",
	}
	attempt.input <- values
	return nil
}

func (runtime *Runtime) CancelMetaLogin(connectionID, generation, attemptID string) (string, error) {
	runtime.mu.Lock()
	if runtime.closed || metaFlowID(runtime.network) == "" ||
		connectionID != runtime.connectionID || generation != runtime.generation ||
		runtime.metaAttempt == nil || runtime.metaAttempt.id != attemptID {
		runtime.mu.Unlock()
		return "", errors.New("stale or foreign Meta login attempt")
	}
	attempt := runtime.metaAttempt
	if attempt.latest.Status != "linked" && attempt.latest.Status != "failed" &&
		attempt.latest.Status != "cancelled" && attempt.latest.Status != "cancelling" {
		attempt.latest = metaLoginStatus{
			Version: 1, ConnectionID: runtime.connectionID, Generation: runtime.generation,
			Network: runtime.network, AttemptID: attempt.id, Status: "cancelling",
		}
	}
	status := attempt.latest
	runtime.mu.Unlock()
	if status.Status == "cancelling" {
		attempt.cancel()
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}
