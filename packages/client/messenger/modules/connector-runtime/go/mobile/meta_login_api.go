package mobile

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/connector-runtime/localmatrix"
)

// The Meta sign-in on the generated bridge (M3): start, read, submit and
// cancel one attempt. The app reads the step again when onMetaLoginStep
// names its attempt.

var errMetaHandle = errors.New("stale or foreign Meta connector handle")

func (runtime *Runtime) currentMetaAttempt(network, connectionID, generation, attemptID string) (*metaAttempt, error) {
	if runtime.closed || metaFlowID(runtime.network) == "" || network != runtime.network ||
		connectionID != runtime.connectionID || generation != runtime.generation ||
		runtime.metaAttempt == nil || runtime.metaAttempt.id != attemptID {
		return nil, errors.New("stale or foreign Meta login attempt")
	}
	return runtime.metaAttempt, nil
}

func (runtime *Runtime) nativeStartMetaLogin(request startMetaLoginRequest) (metaLoginStep, error) {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if runtime.closed || metaFlowID(runtime.network) == "" || request.Network != runtime.network ||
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

// metaSourceField is the source's own field the projected field id names.
func metaSourceField(step *bridgev2.LoginStep, id string) *bridgev2.LoginInputDataField {
	for index := range step.UserInputParams.Fields {
		if step.UserInputParams.Fields[index].ID == id {
			return &step.UserInputParams.Fields[index]
		}
	}
	return nil
}

// checkMetaValue checks one submitted value against the current step's field.
func checkMetaValue(attempt *metaAttempt, id, value string) error {
	var current *metaLoginField
	for index := range attempt.latest.Fields {
		if attempt.latest.Fields[index].ID == id {
			current = &attempt.latest.Fields[index]
		}
	}
	source := metaSourceField(attempt.currentStep, id)
	if current == nil || source == nil {
		return errors.New("Meta login input field is not current")
	}
	if len(value) == 0 || len(value) > 2048 || (source.MinLength > 0 && len(value) < source.MinLength) ||
		(source.MaxLength > 0 && len(value) > source.MaxLength) {
		return errors.New("Meta login input violates source field bounds")
	}
	if source.Validate != nil {
		if validated, err := source.Validate(value); err != nil || validated != value {
			return errors.New("Meta login input fails source validation")
		}
	}
	if current.Type != "select" {
		return nil
	}
	for _, option := range current.Options {
		if option.ID == value {
			return nil
		}
	}
	return errors.New("Meta login choice is not current")
}

func (runtime *Runtime) nativeSubmitMetaLoginStep(request submitMetaLoginStepRequest) (metaLoginStep, error) {
	runtime.mu.Lock()
	attempt, err := runtime.currentMetaAttempt(request.Network, request.ConnectionID, request.Generation, request.AttemptID)
	if err != nil {
		runtime.mu.Unlock()
		return metaLoginStep{}, err
	}
	if attempt.latest.Status != "input_required" || attempt.currentStep == nil ||
		attempt.currentToken != request.StepToken || attempt.inputUsed {
		runtime.mu.Unlock()
		return metaLoginStep{}, errors.New("Meta login is not awaiting this step")
	}
	if len(request.Fields) != len(attempt.latest.Fields) {
		runtime.mu.Unlock()
		return metaLoginStep{}, errors.New("Meta login input field count differs from current step")
	}
	values := make(map[string]string, len(request.Fields))
	for _, field := range request.Fields {
		if _, duplicate := values[field.ID]; duplicate {
			runtime.mu.Unlock()
			return metaLoginStep{}, errors.New("Meta login input field is duplicated")
		}
		if err := checkMetaValue(attempt, field.ID, field.Value); err != nil {
			runtime.mu.Unlock()
			return metaLoginStep{}, err
		}
		values[field.ID] = field.Value
	}
	attempt.inputUsed = true
	attempt.currentStep = nil
	attempt.currentToken = ""
	attempt.latest = runtime.metaEnvelope(attempt.id, metaLoginStep{Status: "starting"})
	attempt.input <- values
	step := attempt.latest
	runtime.mu.Unlock()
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
