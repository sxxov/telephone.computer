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
	// errNoFlow ends a StartLink whose flow no connector the core runs lists.
	errNoFlow = errors.New("start link: no network lists the flow")
	// errNotCreated ends a StartLink whose connector could not make the link. The connector's own error is dropped,
	// since an error reaches the app and its text is the connector's.
	errNotCreated = errors.New("start link: the network could not start the link")
)

// linkRuns is the link runs in progress, by key and by flow, in memory alone (RFC 5.3): a link's steps and the values
// the user submits never reach core.sqlite, the outbox, the upload queue, a deferred payload, an error or a log, and a
// link in progress ends with the process. A link that completed or failed stays, its last row for a screen that
// observes it late, until its flow starts again.
type linkRuns struct {
	mu     sync.Mutex
	byKey  map[string]*linkRun
	byFlow map[string]*linkRun
	// running counts the runs whose connector still runs a step, so Close waits them out before the bridge stops.
	running sync.WaitGroup
}

// LinkFlows lists each flow of the network the core runs, as its connector lists them: none while the core runs no
// network.
func (s *Service) LinkFlows(_ context.Context, _ *corev1.LinkFlowsRequest) (*corev1.LinkFlowsResponse, error) {
	br, _, err := s.loadBridge()
	if err != nil {
		return &corev1.LinkFlowsResponse{}, nil
	}
	name := br.Network.GetName()
	var flows []*corev1.LinkFlow
	for _, flow := range br.Network.GetLoginFlows() {
		flows = append(flows, &corev1.LinkFlow{Key: formatFlowKey(name.NetworkID, flow.ID), NetworkName: name.DisplayName,
			Name: flow.Name.String(), Detail: flow.Description.String()})
	}
	return &corev1.LinkFlowsResponse{Flows: flows}, nil
}

func formatFlowKey(network, flow string) string { return network + "/" + flow }

// StartLink makes the flow's login process through its connector and returns at once; one goroutine then drives the
// process from its first step (linkRun.run), which ObserveLink streams. Starting a flow again cancels the link it
// had. A link that names an account to relink starts the process on that account (linkRun.start), which only the user
// asks for (CN-5).
func (s *Service) StartLink(ctx context.Context, req *corev1.StartLinkRequest) (*corev1.StartLinkResponse, error) {
	br, db, err := s.loadBridge()
	if err != nil {
		return nil, err
	}
	st, err := s.loadStore()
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
		s.log.WarnContext(ctx, "the connector could not make a link", logging.Attr.LogErrClass(err))
		return nil, errNotCreated
	}
	r := makeLinkRun(br.BackgroundCtx, req.GetFlowKey(), req.GetRelinkAccountKey(), network, br, db, st, process)
	if !s.runs.addRun(r, func() bool { loaded, _, err := s.loadBridge(); return err == nil && loaded == br }) {
		r.cancel()
		process.Cancel()
		return nil, errBridgeRestarted
	}
	go func() {
		defer s.runs.running.Done()
		r.run(s)
	}()
	return &corev1.StartLinkResponse{LinkKey: r.key}, nil
}

// SubmitLinkStep hands the values to the link's connector, through the goroutine that drives it, when the request
// answers the step the link shows and that step asks for values. A user input step's fields are checked and cleaned
// first, as bridgev2 checks them (LoginInputDataField.Validate): a value that fails leaves the step showing the
// failure, and gives the connector nothing.
func (s *Service) SubmitLinkStep(_ context.Context, req *corev1.SubmitLinkStepRequest) (
	*corev1.SubmitLinkStepResponse, error,
) {
	refused := &corev1.SubmitLinkStepResponse{Outcome: &corev1.SubmitLinkStepResponse_Refused_{
		Refused: &corev1.SubmitLinkStepResponse_Refused{Reason: corev1.LinkStepRefusal_LINK_STEP_REFUSAL_STEP_PASSED}}}
	r := s.runs.findRun(req.GetLinkKey())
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
		r.showRow(&corev1.LinkStep{Key: row.GetKey(), Instructions: row.GetInstructions(), Error: problem,
			Kind: row.GetKind()}, r.step)
		return &corev1.SubmitLinkStepResponse{Outcome: &corev1.SubmitLinkStepResponse_Accepted_{
			Accepted: &corev1.SubmitLinkStepResponse_Accepted{}}}, nil
	}
	r.submitted <- linkAnswer{cookies: r.step.CookiesParams != nil, values: values}
	r.step = nil // the step is the connector's now: a second submission is refused
	return &corev1.SubmitLinkStepResponse{Outcome: &corev1.SubmitLinkStepResponse_Accepted_{
		Accepted: &corev1.SubmitLinkStepResponse_Accepted{}}}, nil
}

// linkAnswer is what SubmitLinkStep accepted for a step: the values, and whether the step was a cookies step, which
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
			return nil, field.Name.String() + ": " + err.Error()
		}
		values[field.ID] = value
	}
	return values, ""
}

// CancelLink ends the link, whose rows go, so its screen closes: its connector cancels the process once the step it
// runs returns.
func (s *Service) CancelLink(_ context.Context, req *corev1.CancelLinkRequest) (*corev1.CancelLinkResponse, error) {
	if r := s.runs.removeRun(req.GetLinkKey()); r != nil {
		r.end(true)
	}
	return &corev1.CancelLinkResponse{}, nil
}

// ObserveLink sends the link's current step once it has one, then each change: a new step replaces the row, a failed
// check updates it, and a canceled link removes it. A Complete or Failed row is the last, after which it ends, as it
// does once the link is gone; a key that names no link sends no rows and ends.
func (s *Service) ObserveLink(ctx context.Context, req *corev1.ObserveLinkRequest,
	send func(*corev1.ObserveLinkResponse) error,
) error {
	r := s.runs.findRun(req.GetLinkKey())
	if r == nil {
		return send(corev1.NewObserveLinkResponse(true, nil, nil))
	}
	var shown []*corev1.LinkStep
	first := true
	for {
		rows, over, changed := r.readRows()
		switch {
		case first && (rows != nil || over):
			if err := send(corev1.NewObserveLinkResponse(true, rows, nil)); err != nil {
				return err
			}
			shown, first = rows, false
		case !first:
			if update, ok := store.Diff(shown, rows, corev1.NewObserveLinkResponse); ok {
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

// errBridgeRestarted refuses a link begun on a bridge the lifecycle has since unloaded to restart it; the app starts
// the link again, on the new bridge.
var errBridgeRestarted = errors.New("link: the network restarted as the link began")

// addRun adds the run, ending the run its flow had, and reports whether it did: it refuses the run once isLoaded says
// its bridge is no longer the one loaded. It asks under the lock Close takes, so a restart, which unloads the bridge
// before it ends the runs (Close), either ends the run or never sees it.
func (runs *linkRuns) addRun(r *linkRun, isLoaded func() bool) bool {
	runs.mu.Lock()
	if !isLoaded() {
		runs.mu.Unlock()
		return false
	}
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
	return true
}

func (runs *linkRuns) findRun(key string) *linkRun {
	runs.mu.Lock()
	defer runs.mu.Unlock()
	return runs.byKey[key]
}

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
