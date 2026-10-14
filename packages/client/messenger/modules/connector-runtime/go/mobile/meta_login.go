package mobile

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/connector-runtime/localmatrix"
)

// metaAttempt is one Instagram or Messenger sign-in in progress.
type metaAttempt struct {
	id           string
	cancel       context.CancelFunc
	done         chan struct{}
	input        chan map[string]string
	latest       metaLoginStep
	currentStep  *bridgev2.LoginStep
	currentToken string
	inputUsed    bool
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

func projectMetaStep(network string, step *bridgev2.LoginStep) (metaLoginStep, error) {
	if step == nil {
		return metaLoginStep{}, errors.New("source login returned no step")
	}
	if step.Type == bridgev2.LoginStepTypeDisplayAndWait {
		allowed := network == "instagram" && step.StepID == "fi.mau.meta.instagram.caa.afad_wait" ||
			network == "facebook_messenger" && step.StepID == "fi.mau.meta.messengerlite.afad_wait"
		if !allowed || step.DisplayAndWaitParams == nil || step.DisplayAndWaitParams.Type != bridgev2.LoginDisplayTypeNothing ||
			step.DisplayAndWaitParams.Data != "" || step.DisplayAndWaitParams.ImageURL != "" ||
			step.UserInputParams != nil || step.CookiesParams != nil || step.ClientHTTPParams != nil || step.WebAuthnParams != nil || step.CompleteParams != nil {
			return metaLoginStep{}, errors.New("unsupported Meta approval step")
		}
		return metaLoginStep{Status: "waiting_for_approval", Fields: []metaLoginField{}}, nil
	}
	if step.Type != bridgev2.LoginStepTypeUserInput || step.UserInputParams == nil ||
		len(step.UserInputParams.Attachments) != 0 || step.CookiesParams != nil ||
		step.ClientHTTPParams != nil || step.WebAuthnParams != nil || step.DisplayAndWaitParams != nil || step.CompleteParams != nil ||
		len(step.Instructions) > 512 {
		return metaLoginStep{}, errors.New("unsupported Meta input step")
	}
	specs := metaFieldSpecs(network, step.StepID)
	if len(specs) == 0 || len(specs) != len(step.UserInputParams.Fields) || len(specs) > 4 {
		return metaLoginStep{}, errors.New("unknown Meta input step")
	}
	fields := make([]metaLoginField, 0, len(specs))
	for index, expected := range specs {
		field := step.UserInputParams.Fields[index]
		if field.ID != expected.id || field.Type != expected.upstreamType || !validMetaDisplay(field.Name, 128) ||
			field.DefaultValue != "" || field.Pattern != "" || field.MinLength < 0 || field.MaxLength > 2048 {
			return metaLoginStep{}, errors.New("Meta input field differs from reviewed shape")
		}
		label := field.Name
		if step.StepID == "fi.mau.meta.messengerlite.account_selection" {
			label = "Account"
		}
		projection := metaLoginField{ID: field.ID, Type: expected.displayType, Label: label, Options: []metaLoginOption{}}
		if expected.displayType == "select" {
			if len(field.Options) == 0 || len(field.Options) > 20 {
				return metaLoginStep{}, errors.New("Meta choice count exceeds bound")
			}
			seen := make(map[string]struct{}, len(field.Options))
			for _, option := range field.Options {
				if !validMetaDisplay(option, 128) {
					return metaLoginStep{}, errors.New("Meta choice label exceeds bound")
				}
				if _, duplicate := seen[option]; duplicate {
					return metaLoginStep{}, errors.New("Meta choice is ambiguous")
				}
				seen[option] = struct{}{}
				projection.Options = append(projection.Options, metaLoginOption{ID: option, Label: option})
			}
			if step.StepID == "fi.mau.meta.instagram.cookie_consent" &&
				(len(field.Options) != 2 || field.Options[0] != "Continue with required cookies only" || field.Options[1] != "Cancel login") {
				return metaLoginStep{}, errors.New("Instagram consent choices differ from reviewed shape")
			}
		} else if len(field.Options) != 0 {
			return metaLoginStep{}, errors.New("unexpected options on Meta text field")
		}
		fields = append(fields, projection)
	}
	noBack := false
	instructions := step.Instructions
	if instructions == "" {
		instructions = "Enter the requested account details"
	}
	return metaLoginStep{
		Status: "input_required", Instructions: &instructions,
		Fields: fields, CanGoBack: &noBack,
	}, nil
}

// metaStatus records an attempt's new step and tells the app it changed.
func (runtime *Runtime) metaStatus(attempt *metaAttempt, status metaLoginStep) {
	runtime.mu.Lock()
	if runtime.closed || runtime.metaAttempt != attempt ||
		(attempt.latest.Status == "cancelling" && status.Status != "cancelled" && status.Status != "linked") {
		runtime.mu.Unlock()
		return
	}
	attempt.latest = runtime.metaEnvelope(attempt.id, status)
	runtime.mu.Unlock()
	runtime.emitEvent("onMetaLoginStep", attempt.id)
}

// metaEnvelope names the connection and attempt a step belongs to.
func (runtime *Runtime) metaEnvelope(attemptID string, status metaLoginStep) metaLoginStep {
	status.Network, status.ConnectionID, status.Generation = runtime.network, runtime.connectionID, runtime.generation
	status.AttemptID = attemptID
	if status.Fields == nil {
		status.Fields = []metaLoginField{}
	}
	return status
}

func (runtime *Runtime) verifiedMetaAccount(ctx context.Context) string {
	logins, err := runtime.bridge.DB.UserLogin.GetAllForUser(ctx, localmatrix.OwnerID)
	if err != nil || len(logins) != 1 {
		return ""
	}
	login := runtime.bridge.GetCachedUserLoginByID(logins[0].ID)
	if login == nil || login.ID != logins[0].ID || login.Bridge != runtime.bridge ||
		login.BridgeID != localmatrix.BridgeID(runtime.network) ||
		login.UserMXID != localmatrix.OwnerID || login.User == nil ||
		login.User.MXID != localmatrix.OwnerID || login.Client == nil {
		return ""
	}
	return string(login.ID)
}

func (runtime *Runtime) runMetaLogin(ctx context.Context, attempt *metaAttempt) {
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
			runtime.metaStatus(attempt, metaLoginStep{Status: "linked", AccountID: &accountID})
		case ctx.Err() != nil:
			runtime.metaStatus(attempt, metaLoginStep{Status: "cancelled"})
		default:
			runtime.metaStatus(attempt, metaLoginStep{Status: "failed", Code: &failureCode})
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
		stepToken := hex.EncodeToString(token)
		projected.StepToken = &stepToken
		runtime.mu.Lock()
		if runtime.closed || runtime.metaAttempt != attempt || ctx.Err() != nil {
			runtime.mu.Unlock()
			return
		}
		attempt.currentStep = step
		attempt.currentToken = stepToken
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
