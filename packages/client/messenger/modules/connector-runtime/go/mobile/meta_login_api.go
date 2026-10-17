package mobile

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"

	"telephone.computer/connector-runtime/localmatrix"
)

// The Meta sign-in on the generated bridge (M3, NU-13): start, read, finish
// and cancel one attempt. The app reads the step again when onMetaLoginStep
// names its attempt.

var errMetaHandle = errors.New("stale or foreign Meta connector handle")

func (runtime *Runtime) currentMetaAttempt(network, connectionID, generation, attemptID string) (*metaAttempt, error) {
	if _, reviewed := metaWebFlowOf(runtime.network); runtime.closed || !reviewed || network != runtime.network ||
		connectionID != runtime.connectionID || generation != runtime.generation ||
		runtime.metaAttempt == nil || runtime.metaAttempt.id != attemptID {
		return nil, errors.New("stale or foreign Meta login attempt")
	}
	return runtime.metaAttempt, nil
}

func (runtime *Runtime) nativeStartMetaLogin(request startMetaLoginRequest) (metaLoginStep, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	_, reviewed := metaWebFlowOf(runtime.network)
	if runtime.closed || !reviewed || request.Network != runtime.network ||
		request.ConnectionID != runtime.connectionID || request.Generation != runtime.generation {
		return metaLoginStep{}, errMetaHandle
	}
	if runtime.metaAttempt != nil {
		select {
		case <-runtime.metaAttempt.done:
		default:
			return metaLoginStep{}, errors.New("Meta login attempt is already active")
		}
	}
	persisted, err := runtime.bridge.DB.UserLogin.GetAllForUser(context.Background(), localmatrix.OwnerID)
	if err != nil {
		return metaLoginStep{}, fmt.Errorf("read existing Meta account before login: %w", err)
	}
	if len(persisted) != 0 || len(runtime.bridge.GetAllCachedUserLogins()) != 0 {
		return metaLoginStep{}, errors.New("Meta account relinking requires review")
	}
	id := make([]byte, 24)
	if _, err = rand.Read(id); err != nil {
		return metaLoginStep{}, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	attempt := &metaAttempt{id: hex.EncodeToString(id), cancel: cancel, done: make(chan struct{}),
		input: make(chan map[string]string, 1)}
	attempt.latest = runtime.metaEnvelope(attempt.id, metaLoginStep{Status: "starting"})
	runtime.metaAttempt = attempt
	go runtime.runMetaLogin(ctx, attempt)
	return attempt.latest, nil
}

func (runtime *Runtime) nativeReadMetaLoginStep(request metaLoginAttempt) (metaLoginStep, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	attempt, err := runtime.currentMetaAttempt(request.Network, request.ConnectionID, request.Generation, request.AttemptID)
	if err != nil {
		return metaLoginStep{}, err
	}
	return attempt.latest, nil
}

// awaitingMetaWindow is the attempt, when it waits for the person to finish on
// the provider's page under this step token and has not been finished yet.
func (runtime *Runtime) awaitingMetaWindow(request submitMetaLoginStepRequest) (*metaAttempt, error) {
	attempt, err := runtime.currentMetaAttempt(request.Network, request.ConnectionID, request.Generation, request.AttemptID)
	if err != nil {
		return nil, err
	}
	if attempt.latest.Status != "web_login_required" || attempt.currentToken != request.StepToken || attempt.inputUsed {
		return nil, errors.New("Meta login is not awaiting this step")
	}
	return attempt, nil
}

// nativeSubmitMetaLoginStep finishes the provider's page: it reads the
// window's cookies on this phone and hands them to the login. A window that
// does not hold the sign-in yet leaves the step as it was, with a notice.
func (runtime *Runtime) nativeSubmitMetaLoginStep(request submitMetaLoginStepRequest) (metaLoginStep, error) {
	runtime.mu.Lock()
	attempt, err := runtime.awaitingMetaWindow(request)
	source := runtime.cookies
	runtime.mu.Unlock()
	if err != nil {
		return metaLoginStep{}, err
	}
	flow, _ := metaWebFlowOf(request.Network)
	if source == nil {
		return metaLoginStep{}, errors.New("no sign-in window on this phone")
	}
	// The platform answers a cookie read from its own thread, so the lock is not held.
	cookies, complete, err := readWebCookies(source, flow)
	if err != nil {
		runtime.metaWindowLog("unreadable", 0)
		return metaLoginStep{}, err
	}
	if !complete {
		runtime.metaWindowLog("not_signed_in", len(cookies))
		runtime.mu.Lock()
		defer runtime.mu.Unlock()
		if _, err := runtime.awaitingMetaWindow(request); err != nil {
			return metaLoginStep{}, err
		}
		notice := "not_signed_in"
		step := attempt.latest
		step.Notice = &notice
		return step, nil
	}
	// The login goroutine empties the map once it has used it, so the count is taken first.
	held := len(cookies)
	runtime.mu.Lock()
	if _, err := runtime.awaitingMetaWindow(request); err != nil {
		runtime.mu.Unlock()
		return metaLoginStep{}, err
	}
	attempt.inputUsed = true
	attempt.currentToken = ""
	attempt.latest = runtime.metaEnvelope(attempt.id, metaLoginStep{Status: "starting"})
	attempt.input <- cookies
	step := attempt.latest
	runtime.mu.Unlock()
	runtime.metaWindowLog("captured", held)
	runtime.emitEvent("onMetaLoginStep", attempt.id)
	return step, nil
}

func (runtime *Runtime) nativeCancelMetaLogin(request metaLoginAttempt) (metaLoginStep, error) {
	runtime.mu.Lock()
	attempt, err := runtime.currentMetaAttempt(request.Network, request.ConnectionID, request.Generation, request.AttemptID)
	if err != nil {
		runtime.mu.Unlock()
		return metaLoginStep{}, err
	}
	switch attempt.latest.Status {
	case "linked", "failed", "cancelled", "cancelling":
	default:
		attempt.latest = runtime.metaEnvelope(attempt.id, metaLoginStep{Status: "cancelling"})
	}
	step := attempt.latest
	runtime.mu.Unlock()
	if step.Status == "cancelling" {
		attempt.cancel()
		runtime.emitEvent("onMetaLoginStep", attempt.id)
	}
	return step, nil
}
