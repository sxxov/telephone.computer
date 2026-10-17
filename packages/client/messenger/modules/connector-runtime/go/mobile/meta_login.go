package mobile

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// metaAttempt is one Instagram or Messenger sign-in in progress: the
// provider's page in the app's window (meta_web.go), then mautrix-meta's own
// cookie login with what the window holds.
type metaAttempt struct {
	id     string
	cancel context.CancelFunc
	done   chan struct{}
	// input carries the cookies read from the window to the login goroutine.
	input        chan map[string]string
	latest       metaLoginStep
	currentToken string
	inputUsed    bool
}

// metaEnvelope names the connection and attempt a step belongs to.
func (runtime *Runtime) metaEnvelope(attemptID string, status metaLoginStep) metaLoginStep {
	status.Network, status.ConnectionID, status.Generation = runtime.network, runtime.connectionID, runtime.generation
	status.AttemptID = attemptID
	return status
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

// completedMetaAccount is the account a finished sign-in step names, when the
// step is the one a cookie login ends with.
func completedMetaAccount(step *bridgev2.LoginStep) (string, bool) {
	if step == nil || step.Type != bridgev2.LoginStepTypeComplete || step.CompleteParams == nil ||
		step.CompleteParams.UserLogin == nil || step.CompleteParams.UserLoginID == "" ||
		step.CompleteParams.UserLogin.User == nil ||
		step.CompleteParams.UserLogin.User.MXID != localmatrix.OwnerID ||
		step.CompleteParams.UserLogin.Client == nil {
		return "", false
	}
	return string(step.CompleteParams.UserLoginID), true
}

// metaWindowLog records the sign-in window's boundary outcomes: a state and a
// count, never a cookie name or value.
func (runtime *Runtime) metaWindowLog(state string, count int) {
	mediaLog(runtime.network)("meta_login.window", devicesync.Fields{"state": state, "count": count})
}

// clearMetaWindow empties the sign-in window, so a sign-in leaves nothing in
// it and the next one starts empty.
func (runtime *Runtime) clearMetaWindow(source CookieSource) {
	if source == nil {
		return
	}
	if source.ClearCookies() != nil {
		runtime.metaWindowLog("clear_failed", 0)
		return
	}
	runtime.metaWindowLog("cleared", 0)
}

func newMetaStepToken() (string, error) {
	token := make([]byte, 24)
	if _, err := rand.Read(token); err != nil {
		return "", err
	}
	return hex.EncodeToString(token), nil
}

// startMetaWindow runs the connector's cookie login to its first step and
// publishes the provider's page, with the window emptied first. It returns the
// login process, or the failure code the attempt ends with.
func (runtime *Runtime) startMetaWindow(ctx context.Context, attempt *metaAttempt, flow metaWebFlow, source CookieSource) (bridgev2.LoginProcessCookies, string, error) {
	owner, err := runtime.bridge.GetUserByMXID(ctx, localmatrix.OwnerID)
	if err != nil || owner == nil || !owner.Permissions.Login {
		return nil, "source_login_failed", errors.New("no owner to sign in")
	}
	process, err := runtime.bridge.Network.CreateLogin(ctx, owner, flow.flowID)
	if err != nil || process == nil {
		return nil, "source_login_failed", errors.New("no sign-in flow")
	}
	cookieLogin, ok := process.(bridgev2.LoginProcessCookies)
	if !ok {
		process.Cancel()
		return nil, "unsupported_auth_step", errors.New("flow takes no cookies")
	}
	step, err := process.Start(ctx)
	if err != nil {
		process.Cancel()
		return nil, "source_login_failed", err
	}
	projected, err := projectWebStep(runtime.network, step)
	if err != nil {
		process.Cancel()
		return nil, "unsupported_auth_step", err
	}
	if source.ClearCookies() != nil {
		process.Cancel()
		runtime.metaWindowLog("clear_failed", 0)
		return nil, "source_login_failed", errors.New("window not emptied")
	}
	token, err := newMetaStepToken()
	if err != nil {
		process.Cancel()
		return nil, "source_login_failed", err
	}
	projected.StepToken = &token
	runtime.mu.Lock()
	if runtime.closed || runtime.metaAttempt != attempt || ctx.Err() != nil {
		runtime.mu.Unlock()
		process.Cancel()
		return nil, "source_login_failed", errors.New("attempt ended")
	}
	attempt.currentToken = token
	attempt.inputUsed = false
	runtime.mu.Unlock()
	runtime.metaWindowLog("shown", 0)
	runtime.metaStatus(attempt, projected)
	return cookieLogin, "", nil
}

// runMetaLogin is one attempt: show the provider's page, wait for the person
// to finish on it, give the window's cookies to the connector's cookie login,
// and report the account it verified. The window is emptied however it ends.
func (runtime *Runtime) runMetaLogin(ctx context.Context, attempt *metaAttempt) {
	failureCode := "source_login_failed"
	var expectedAccount string
	source := runtime.cookieSource()
	defer func() {
		runtime.clearMetaWindow(source)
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
		attempt.currentToken = ""
		runtime.mu.Unlock()
		close(attempt.done)
	}()
	flow, ok := metaWebFlowOf(runtime.network)
	if !ok || source == nil {
		failureCode = "unsupported_auth_step"
		return
	}
	cookieLogin, code, err := runtime.startMetaWindow(ctx, attempt, flow, source)
	if err != nil {
		failureCode = code
		return
	}
	defer cookieLogin.Cancel()
	var cookies map[string]string
	select {
	case <-ctx.Done():
		return
	case cookies = <-attempt.input:
	}
	step, err := cookieLogin.SubmitCookies(ctx, cookies)
	for name := range cookies {
		delete(cookies, name)
	}
	if err != nil {
		if ctx.Err() == nil {
			failureCode = metaFailureCode(err)
		}
		return
	}
	account, complete := completedMetaAccount(step)
	if !complete {
		failureCode = "unsupported_auth_step"
		return
	}
	expectedAccount = account
}
