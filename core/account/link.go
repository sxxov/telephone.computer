package account

import (
	"context"
	"errors"
	"sync"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
	"telephone.computer/shared/logging"
)

var (
	// errNoFlow ends a StartLogin whose flow no connector the core runs lists.
	errNoFlow = errors.New("start login: no network lists the flow")
	// errNotCreated ends a StartLogin whose connector could not make the login. The connector's own error is dropped,
	// since an error reaches the app and its text is the connector's.
	errNotCreated = errors.New("start login: the network could not start the login")
)

// linkRuns is the link runs in progress, by key and by flow, in memory alone (RFC 5.3): a login's steps and the values
// the user submits never reach core.sqlite, the outbox, the upload queue, a deferred payload, an error or a log, and a
// login in progress ends with the process. A login that completed or failed stays, its last row for a screen that
// observes it late, until its flow starts again.
type linkRuns struct {
	mu     sync.Mutex
	byKey  map[string]*linkRun
	byFlow map[string]*linkRun
	// running counts the runs whose connector still runs a step, so Close waits them out before the bridge stops.
	running sync.WaitGroup
}

// LoginFlows lists each flow of the network the core runs, as its connector lists them: none while the core runs no
// network.
func (s *Service) LoginFlows(_ context.Context, _ *corev1.LoginFlowsRequest) (*corev1.LoginFlowsResponse, error) {
	br, err := s.loadBridge()
	if err != nil {
		return &corev1.LoginFlowsResponse{}, nil
	}
	name := br.Network.GetName()
	var flows []*corev1.LoginFlow
	for _, flow := range br.Network.GetLoginFlows() {
		flows = append(flows, &corev1.LoginFlow{Key: formatFlowKey(name.NetworkID, flow.ID), NetworkName: name.DisplayName,
			Name: flow.Name, Detail: flow.Description})
	}
	return &corev1.LoginFlowsResponse{Flows: flows}, nil
}

// formatFlowKey returns a flow's key: its network's id, then the connector's id for it.
func formatFlowKey(network, flow string) string { return network + "/" + flow }

// StartLogin makes the flow's login process through its connector and returns at once; one goroutine then drives the
// process from its first step (linkRun.run), which ObserveLogin streams. Starting a flow again cancels the login it
// had.
func (s *Service) StartLogin(ctx context.Context, req *corev1.StartLoginRequest) (*corev1.StartLoginResponse, error) {
	br, err := s.loadBridge()
	if err != nil {
		return nil, err
	}
	network := br.Network.GetName().NetworkID
	var flowID string
	for _, flow := range br.Network.GetLoginFlows() {
		if formatFlowKey(network, flow.ID) == req.GetFlowKey() {
			flowID = flow.ID
		}
	}
	if flowID == "" {
		return nil, errNoFlow
	}
	user, err := br.GetUserByMXID(ctx, bridge.UserID)
	if err != nil {
		s.log.ErrorContext(ctx, "the bridge's user could not be loaded", logging.Attr.LogErrClass(err))
		return nil, errNotCreated
	}
	process, err := br.Network.CreateLogin(ctx, user, flowID)
	if err != nil {
		s.log.WarnContext(ctx, "the connector could not make a login", logging.Attr.LogErrClass(err))
		return nil, errNotCreated
	}
	r := makeLinkRun(br.BackgroundCtx, req.GetFlowKey(), network, br, process)
	s.runs.addRun(r)
	go func() {
		defer s.runs.running.Done()
		r.run(s.log)
	}()
	return &corev1.StartLoginResponse{LoginKey: r.key}, nil
}

// SubmitLoginStep hands the values to the login's connector, through the goroutine that drives it, when the request
// answers the step the login shows and that step asks for values. A user input step's fields are checked and cleaned
// first, as bridgev2 checks them (LoginInputDataField.Validate): a value that fails leaves the step showing the
// failure, and gives the connector nothing.
func (s *Service) SubmitLoginStep(_ context.Context, req *corev1.SubmitLoginStepRequest) (
	*corev1.SubmitLoginStepResponse, error,
) {
	refused := &corev1.SubmitLoginStepResponse{Outcome: &corev1.SubmitLoginStepResponse_Refused_{
		Refused: &corev1.SubmitLoginStepResponse_Refused{Reason: corev1.LoginStepRefusal_LOGIN_STEP_REFUSAL_STEP_PASSED}}}
	r := s.runs.findRun(req.GetLoginKey())
	if r == nil {
		return refused, nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.over || r.step == nil || r.row.GetKey() != req.GetStepKey() {
		return refused, nil
	}
	given := make(map[string]string, len(req.GetInputs()))
	for _, input := range req.GetInputs() {
		given[input.GetId()] = input.GetValue()
	}
	values, problem := checkStepValues(r.step, given)
	if problem != "" {
		row := r.row
		r.showRow(&corev1.LoginStep{Key: row.GetKey(), Instructions: row.GetInstructions(), Error: problem,
			Kind: row.GetKind()}, r.step)
		return &corev1.SubmitLoginStepResponse{Outcome: &corev1.SubmitLoginStepResponse_Accepted_{
			Accepted: &corev1.SubmitLoginStepResponse_Accepted{}}}, nil
	}
	r.submitted <- linkAnswer{cookies: r.step.CookiesParams != nil, values: values}
	r.step = nil // the step is the connector's now: a second submission is refused
	return &corev1.SubmitLoginStepResponse{Outcome: &corev1.SubmitLoginStepResponse_Accepted_{
		Accepted: &corev1.SubmitLoginStepResponse_Accepted{}}}, nil
}

// linkAnswer is what SubmitLoginStep accepted for a step: the values, and whether the step was a cookies step, which
// says how the connector takes them.
type linkAnswer struct {
	cookies bool
	values  map[string]string
}

// checkStepValues returns the values to submit for step from what the user gave, by field id, or the first field's
// problem. A user input field's value is checked and cleaned as bridgev2's own login command does; a cookies step's
// values go as the web view read them, as bridge.ReadLoginCookies checks them.
func checkStepValues(step *bridgev2.LoginStep, given map[string]string) (map[string]string, string) {
	if step.CookiesParams != nil {
		return bridge.ReadLoginCookies(step.CookiesParams.Fields, given)
	}
	values := map[string]string{}
	for _, field := range step.UserInputParams.Fields {
		field.FillDefaultValidate()
		value, err := field.Validate(given[field.ID])
		if err != nil {
			return nil, field.Name + ": " + err.Error()
		}
		values[field.ID] = value
	}
	return values, ""
}

// CancelLogin ends the login, whose rows go, so its screen closes: its connector cancels the process once the step it
// runs returns.
func (s *Service) CancelLogin(_ context.Context, req *corev1.CancelLoginRequest) (*corev1.CancelLoginResponse, error) {
	if r := s.runs.removeRun(req.GetLoginKey()); r != nil {
		r.end(true)
	}
	return &corev1.CancelLoginResponse{}, nil
}

// ObserveLogin sends the login's current step once it has one, then each change: a new step replaces the row, a
// failed check updates it, and a canceled login removes it. A Complete or Failed row is the last, after which it ends,
// as it does once the login is gone; a key that names no login sends no rows and ends.
func (s *Service) ObserveLogin(ctx context.Context, req *corev1.ObserveLoginRequest,
	send func(*corev1.ObserveLoginResponse) error,
) error {
	r := s.runs.findRun(req.GetLoginKey())
	if r == nil {
		return send(corev1.NewObserveLoginResponse(true, nil, nil))
	}
	var shown []*corev1.LoginStep
	first := true
	for {
		rows, over, changed := r.readRows()
		switch {
		case first && (rows != nil || over):
			if err := send(corev1.NewObserveLoginResponse(true, rows, nil)); err != nil {
				return err
			}
			shown, first = rows, false
		case !first:
			if update, ok := store.Diff(shown, rows, corev1.NewObserveLoginResponse); ok {
				if err := send(update); err != nil {
					return err
				}
				shown = rows
			}
		}
		if over {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-changed:
		}
	}
}

// addRun adds the run, ending the run its flow had.
func (runs *linkRuns) addRun(r *linkRun) {
	runs.mu.Lock()
	if runs.byKey == nil {
		runs.byKey, runs.byFlow = map[string]*linkRun{}, map[string]*linkRun{}
	}
	old := runs.byFlow[r.flow]
	if old != nil {
		delete(runs.byKey, old.key)
	}
	runs.byKey[r.key], runs.byFlow[r.flow] = r, r
	runs.running.Add(1)
	runs.mu.Unlock()
	if old != nil {
		old.end(true)
	}
}

// findRun finds the run the key names, or nil.
func (runs *linkRuns) findRun(key string) *linkRun {
	runs.mu.Lock()
	defer runs.mu.Unlock()
	return runs.byKey[key]
}

// removeRun takes the run the key names out, and returns it, or nil.
func (runs *linkRuns) removeRun(key string) *linkRun {
	runs.mu.Lock()
	defer runs.mu.Unlock()
	r := runs.byKey[key]
	if r != nil {
		delete(runs.byKey, key)
		delete(runs.byFlow, r.flow)
	}
	return r
}
