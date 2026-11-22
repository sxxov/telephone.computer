package core

import (
	"context"
	"crypto/rand"
	"errors"
	"regexp"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
	"telephone.computer/shared/logging"
)

// loginLife bounds a login in progress, as bridgev2's provisioning bounds one: a login still unfinished this long after
// it started fails.
const loginLife = 30 * time.Minute

var (
	// errNoFlow ends a StartLogin whose flow no connector the core runs lists.
	errNoFlow = errors.New("start login: no network lists the flow")
	// errNotCreated ends a StartLogin whose connector could not make the login. The connector's own error is dropped,
	// since an error reaches the app and its text is the connector's.
	errNotCreated = errors.New("start login: the network could not start the login")
)

// What a Failed row says when the core ends a login itself, rather than the connector with a message of its own.
const (
	failedTimeout = "The login took too long. Start again."
	failedPasskey = "This account asks for a passkey, which this app cannot use yet."
	failedStep    = "The network asked for a step this app cannot show."
	failedNetwork = "The network could not link the account. Start again."
)

// logins is the core's logins in progress, in memory alone (RFC 5.3): a login's steps and the values the user submits
// never reach core.sqlite, the outbox, the upload queue, a deferred payload, an error or a log, and a login in progress
// ends with the process. A login that completed or failed stays, its last row for a screen that observes it late,
// until its flow starts again.
type logins struct {
	mu     sync.Mutex
	byKey  map[string]*login
	byFlow map[string]*login
	// driving counts the logins whose connector still runs a step, so Close waits them out before it stops the bridge.
	driving sync.WaitGroup
}

// login is one login in progress: bridgev2's login process for a flow, which one goroutine drives (login.drive), so
// the process is never called from two at once.
type login struct {
	key, flow string
	network   string // the connector's network id, which names the account the login links
	bridge    *bridgev2.Bridge
	process   bridgev2.LoginProcess
	ctx       context.Context // ends when the login is canceled or its time runs out
	cancel    context.CancelFunc
	// submitted takes the answer SubmitLoginStep accepted for the current step, to the goroutine that drives the login.
	submitted chan answered

	mu   sync.Mutex
	n    int                 // the steps the connector has given, which mints each row's key
	row  *corev1.LoginStep   // the row ObserveLogin shows: the current step, or the last; nil before the first and once canceled
	step *bridgev2.LoginStep // the connector's step that row shows while it waits for the user's input
	over bool                // set once the login completed, failed or was canceled
	// unlink is set when the user ended the login, by canceling it or starting its flow again.
	unlink bool
	// changed closes when row or over changes, and is then replaced.
	changed chan struct{}
}

// LoginFlows lists each flow of the network the core runs, as its connector lists them: none while the core runs no
// network.
func (c *Core) LoginFlows(_ context.Context, _ *corev1.LoginFlowsRequest) (*corev1.LoginFlowsResponse, error) {
	br := c.bridge.Load()
	if br == nil {
		return &corev1.LoginFlowsResponse{}, nil
	}
	name := br.Network.GetName()
	var flows []*corev1.LoginFlow
	for _, flow := range br.Network.GetLoginFlows() {
		flows = append(flows, &corev1.LoginFlow{Key: flowKey(name.NetworkID, flow.ID), NetworkName: name.DisplayName,
			Name: flow.Name, Detail: flow.Description})
	}
	return &corev1.LoginFlowsResponse{Flows: flows}, nil
}

// flowKey is a flow's key: its network's id, then the connector's id for it.
func flowKey(network, flow string) string { return network + "/" + flow }

// StartLogin makes the flow's login process through its connector and returns at once; one goroutine then drives the
// process from its first step (login.drive), which ObserveLogin streams. Starting a flow again cancels the login it had.
func (c *Core) StartLogin(ctx context.Context, req *corev1.StartLoginRequest) (*corev1.StartLoginResponse, error) {
	br := c.bridge.Load()
	if br == nil {
		return nil, ErrNotStarted
	}
	network := br.Network.GetName().NetworkID
	var flowID string
	for _, flow := range br.Network.GetLoginFlows() {
		if flowKey(network, flow.ID) == req.GetFlowKey() {
			flowID = flow.ID
		}
	}
	if flowID == "" {
		return nil, errNoFlow
	}
	user, err := br.GetUserByMXID(ctx, bridge.UserID)
	if err != nil {
		c.log.ErrorContext(ctx, "the bridge's user could not be loaded", logging.Attr.ErrClass(err))
		return nil, errNotCreated
	}
	process, err := br.Network.CreateLogin(ctx, user, flowID)
	if err != nil {
		c.log.WarnContext(ctx, "the connector could not make a login", logging.Attr.ErrClass(err))
		return nil, errNotCreated
	}
	lctx, cancel := context.WithTimeout(br.BackgroundCtx, loginLife)
	l := &login{key: rand.Text(), flow: req.GetFlowKey(), network: network, bridge: br, process: process, ctx: lctx,
		cancel: cancel, submitted: make(chan answered, 1), changed: make(chan struct{})}
	c.logins.put(l)
	go c.drive(l)
	return &corev1.StartLoginResponse{LoginKey: l.key}, nil
}

// SubmitLoginStep hands the values to the login's connector, through the goroutine that drives it, when the request
// answers the step the login shows and that step asks for values. A user input step's fields are checked and cleaned
// first, as bridgev2 checks them (LoginInputDataField.Validate): a value that fails leaves the step showing the
// failure, and gives the connector nothing.
func (c *Core) SubmitLoginStep(_ context.Context, req *corev1.SubmitLoginStepRequest) (
	*corev1.SubmitLoginStepResponse, error,
) {
	refused := &corev1.SubmitLoginStepResponse{Outcome: &corev1.SubmitLoginStepResponse_Refused_{
		Refused: &corev1.SubmitLoginStepResponse_Refused{Reason: corev1.LoginStepRefusal_LOGIN_STEP_REFUSAL_STEP_PASSED}}}
	l := c.logins.get(req.GetLoginKey())
	if l == nil {
		return refused, nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.over || l.step == nil || l.row.GetKey() != req.GetStepKey() {
		return refused, nil
	}
	given := make(map[string]string, len(req.GetInputs()))
	for _, input := range req.GetInputs() {
		given[input.GetId()] = input.GetValue()
	}
	values, problem := answer(l.step, given)
	if problem != "" {
		row := l.row
		l.show(&corev1.LoginStep{Key: row.GetKey(), Instructions: row.GetInstructions(), Error: problem,
			Kind: row.GetKind()}, l.step)
		return &corev1.SubmitLoginStepResponse{Outcome: &corev1.SubmitLoginStepResponse_Accepted_{
			Accepted: &corev1.SubmitLoginStepResponse_Accepted{}}}, nil
	}
	l.submitted <- answered{cookies: l.step.CookiesParams != nil, values: values}
	l.step = nil // the step is the connector's now: a second submission is refused
	return &corev1.SubmitLoginStepResponse{Outcome: &corev1.SubmitLoginStepResponse_Accepted_{
		Accepted: &corev1.SubmitLoginStepResponse_Accepted{}}}, nil
}

// answered is what SubmitLoginStep accepted for a step: the values, and whether the step was a cookies step, which
// says how the connector takes them.
type answered struct {
	cookies bool
	values  map[string]string
}

// answer is the values to submit for step from what the user gave, by field id, or the first field's problem. A user
// input field's value is checked and cleaned as bridgev2's own login command does; a cookies step's values go as the
// web view read them, once each required field has one and each matches its field's pattern.
func answer(step *bridgev2.LoginStep, given map[string]string) (map[string]string, string) {
	values := map[string]string{}
	if step.CookiesParams != nil {
		for _, field := range step.CookiesParams.Fields {
			value, ok := given[field.ID]
			if !ok || value == "" {
				if field.Required {
					return nil, field.ID + ": required"
				}
				continue
			}
			if field.Pattern != "" {
				if matched, err := regexp.MatchString(field.Pattern, value); err != nil || !matched {
					return nil, field.ID + ": doesn't match regex `" + field.Pattern + "`"
				}
			}
			values[field.ID] = value
		}
		return values, ""
	}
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
func (c *Core) CancelLogin(_ context.Context, req *corev1.CancelLoginRequest) (*corev1.CancelLoginResponse, error) {
	if l := c.logins.remove(req.GetLoginKey()); l != nil {
		l.end(true)
	}
	return &corev1.CancelLoginResponse{}, nil
}

// ObserveLogin sends the login's current step once it has one, then each change: a new step replaces the row, a
// failed check updates it, and a canceled login removes it. A Complete or Failed row is the last, after which it ends,
// as it does once the login is gone; a key that names no login sends no rows and ends.
func (c *Core) ObserveLogin(ctx context.Context, req *corev1.ObserveLoginRequest,
	send func(*corev1.ObserveLoginResponse) error,
) error {
	l := c.logins.get(req.GetLoginKey())
	if l == nil {
		return send(corev1.NewObserveLoginResponse(true, nil, nil))
	}
	var shown []*corev1.LoginStep
	first := true
	for {
		rows, over, changed := l.current()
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

// endLogins cancels every login and waits until no connector runs a step, so the bridge can stop.
func (c *Core) endLogins() {
	c.logins.mu.Lock()
	all := c.logins.byKey
	c.logins.byKey, c.logins.byFlow = nil, nil
	c.logins.mu.Unlock()
	for _, l := range all {
		l.end(false)
	}
	c.logins.driving.Wait()
}

// put adds the login, ending the login its flow had.
func (ls *logins) put(l *login) {
	ls.mu.Lock()
	if ls.byKey == nil {
		ls.byKey, ls.byFlow = map[string]*login{}, map[string]*login{}
	}
	old := ls.byFlow[l.flow]
	if old != nil {
		delete(ls.byKey, old.key)
	}
	ls.byKey[l.key], ls.byFlow[l.flow] = l, l
	ls.driving.Add(1)
	ls.mu.Unlock()
	if old != nil {
		old.end(true)
	}
}

// get is the login the key names, or nil.
func (ls *logins) get(key string) *login {
	ls.mu.Lock()
	defer ls.mu.Unlock()
	return ls.byKey[key]
}

// remove takes the login the key names out, and returns it, or nil.
func (ls *logins) remove(key string) *login {
	ls.mu.Lock()
	defer ls.mu.Unlock()
	l := ls.byKey[key]
	if l != nil {
		delete(ls.byKey, key)
		delete(ls.byFlow, l.flow)
	}
	return l
}
