package core

import (
	"context"
	"crypto/rand"
	"errors"
	"strconv"
	"sync"
	"time"

	"telephone.computer/shared/canon"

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
		flows = append(flows, &corev1.LoginFlow{Key: formatFlowKey(name.NetworkID, flow.ID), NetworkName: name.DisplayName,
			Name: flow.Name, Detail: flow.Description})
	}
	return &corev1.LoginFlowsResponse{Flows: flows}, nil
}

// formatFlowKey returns a flow's key: its network's id, then the connector's id for it.
func formatFlowKey(network, flow string) string { return network + "/" + flow }

// StartLogin makes the flow's login process through its connector and returns at once; one goroutine then drives the
// process from its first step (login.drive), which ObserveLogin streams. Starting a flow again cancels the login it
// had.
func (c *Core) StartLogin(ctx context.Context, req *corev1.StartLoginRequest) (*corev1.StartLoginResponse, error) {
	br := c.bridge.Load()
	if br == nil {
		return nil, ErrNotStarted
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
		c.log.ErrorContext(ctx, "the bridge's user could not be loaded", logging.Attr.LogErrClass(err))
		return nil, errNotCreated
	}
	process, err := br.Network.CreateLogin(ctx, user, flowID)
	if err != nil {
		c.log.WarnContext(ctx, "the connector could not make a login", logging.Attr.LogErrClass(err))
		return nil, errNotCreated
	}
	lctx, cancel := context.WithTimeout(br.BackgroundCtx, loginLife)
	l := &login{key: rand.Text(), flow: req.GetFlowKey(), network: network, bridge: br, process: process, ctx: lctx,
		cancel: cancel, submitted: make(chan answered, 1), changed: make(chan struct{})}
	c.logins.put(l)
	go c.driveLogin(l)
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
	l := c.logins.find(req.GetLoginKey())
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
// web view read them, as bridge.ReadLoginCookies checks them.
func answer(step *bridgev2.LoginStep, given map[string]string) (map[string]string, string) {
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
	l := c.logins.find(req.GetLoginKey())
	if l == nil {
		return send(corev1.NewObserveLoginResponse(true, nil, nil))
	}
	var shown []*corev1.LoginStep
	first := true
	for {
		rows, over, changed := l.read()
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

// find finds the login the key names, or nil.
func (ls *logins) find(key string) *login {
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

// driveLogin runs the login's process on this goroutine alone, from its first step to its last: it waits with the
// connector while a step displays something, takes the values SubmitLoginStep accepts while a step asks for them,
// and ends the process once the login fails or is canceled. Every error the connector returns ends the login, as
// bridgev2's provisioning treats them.
func (c *Core) driveLogin(l *login) {
	defer c.logins.driving.Done()
	var step *bridgev2.LoginStep
	var err error
	if params, ok := l.process.(bridgev2.LoginProcessWithParams); ok {
		step, err = params.StartWithParams(l.ctx, bridgev2.LoginStartParams{})
	} else {
		step, err = l.process.Start(l.ctx)
	}
	for {
		switch l.advance(step, err) {
		case waiting:
			step, err = l.process.(bridgev2.LoginProcessDisplayAndWait).Wait(l.ctx)
		case asking:
			select {
			case answer := <-l.submitted:
				step, err = l.submit(answer)
			case <-l.ctx.Done():
				step, err = nil, l.ctx.Err()
			}
		case failed:
			c.log.WarnContext(l.ctx, "a login failed", logging.Attr.LogErrClass(err))
			l.process.Cancel()
			return
		case canceled:
			l.process.Cancel()
			return
		case unlinking:
			// The connector linked the account after the user canceled the login: log it out through bridgev2,
			// which forgets the device. The chats it wrote meanwhile stay until the core's Logout erases them too.
			ul := step.CompleteParams.UserLogin
			if ul == nil {
				ul = l.bridge.GetCachedUserLoginByID(step.CompleteParams.UserLoginID)
			}
			if ul != nil {
				ul.Logout(context.WithoutCancel(l.ctx))
			}
			return
		case completed:
			return
		}
	}
}

// submit hands the accepted answer to the connector, as the kind of step it answered, unless the login ended since
// SubmitLoginStep accepted it: a canceled login gives the connector nothing.
func (l *login) submit(answer answered) (*bridgev2.LoginStep, error) {
	l.mu.Lock()
	over := l.over
	l.mu.Unlock()
	if over {
		return nil, context.Canceled
	}
	if answer.cookies {
		if process, ok := l.process.(bridgev2.LoginProcessCookies); ok {
			return process.SubmitCookies(l.ctx, answer.values)
		}
	} else if process, ok := l.process.(bridgev2.LoginProcessUserInput); ok {
		return process.SubmitUserInput(l.ctx, answer.values)
	}
	return nil, errNoLoginAnswer
}

// errNoLoginAnswer fails a login whose process cannot take the answer to the step it gave, which advance never shows.
var errNoLoginAnswer = errors.New("login: the process cannot take its step's answer")

// loginNext is what the login does after the connector gave step, or err.
type loginNext int

const (
	waiting   loginNext = iota // the step displays something while the connector waits for the network
	asking                     // the step asks for values, which SubmitLoginStep gives
	completed                  // the login linked an account
	failed                     // the login failed, and its process ends
	canceled                   // the login was canceled or the core closes, and its process ends
	unlinking                  // the connector linked an account after the user canceled the login, which unlinks it
)

// advance shows what the connector gave, and says what the login does next. A step whose type the apps do not draw, or
// that the process cannot answer, fails the login, never the core.
//
// A complete step means the connector has linked the account already, so it wins over everything else that ended the
// login meanwhile: the login's time running out shows it as bridgev2's provisioning still returns it, and the core's
// Close keeps the account. Only a user who canceled the login, or started its flow again, has it unlinked.
func (l *login) advance(step *bridgev2.LoginStep, err error) loginNext {
	l.mu.Lock()
	defer l.mu.Unlock()
	if err == nil && step != nil && step.Type == bridgev2.LoginStepTypeComplete && step.CompleteParams != nil {
		switch {
		case l.over && l.unlink:
			return unlinking
		case l.over:
			return completed
		}
		l.n++
		l.show(&corev1.LoginStep{Key: step.StepID + "#" + strconv.Itoa(l.n), Instructions: step.Instructions,
			Kind: &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_Complete_{Complete: &corev1.LoginStepKind_Complete{
				AccountKey: canon.FormatAccountKey(l.network, string(step.CompleteParams.UserLoginID))}}}}, nil)
		l.over = true
		l.cancel()
		return completed
	}
	switch {
	case l.over:
		return canceled
	case errors.Is(l.ctx.Err(), context.DeadlineExceeded):
		l.fail(failedTimeout)
		return failed
	case l.ctx.Err() != nil:
		return canceled
	case err != nil:
		var said bridgev2.RespError
		if errors.As(err, &said) && said.Err != "" {
			l.fail(said.Err)
		} else {
			l.fail(failedNetwork)
		}
		return failed
	case step == nil:
		l.fail(failedNetwork)
		return failed
	}
	l.n++
	row := &corev1.LoginStep{Key: step.StepID + "#" + strconv.Itoa(l.n), Instructions: step.Instructions}
	switch _, displays := l.process.(bridgev2.LoginProcessDisplayAndWait); {
	case step.Type == bridgev2.LoginStepTypeWebAuthn:
		l.fail(failedPasskey)
		return failed
	case step.Type == bridgev2.LoginStepTypeDisplayAndWait && step.DisplayAndWaitParams != nil && displays:
		display, ok := displayTypes[step.DisplayAndWaitParams.Type]
		if !ok {
			break
		}
		row.Kind = &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_DisplayAndWait_{
			DisplayAndWait: &corev1.LoginStepKind_DisplayAndWait{Display: display,
				Data: step.DisplayAndWaitParams.Data}}}
		l.show(row, nil)
		return waiting
	case step.Type == bridgev2.LoginStepTypeUserInput && step.UserInputParams != nil:
		if _, ok := l.process.(bridgev2.LoginProcessUserInput); !ok {
			break
		}
		row.Kind = &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_UserInput_{
			UserInput: &corev1.LoginStepKind_UserInput{Fields: convertLoginFields(step.UserInputParams.Fields)}}}
		l.show(row, step)
		return asking
	case step.Type == bridgev2.LoginStepTypeCookies && step.CookiesParams != nil:
		if _, ok := l.process.(bridgev2.LoginProcessCookies); !ok {
			break
		}
		row.Kind = &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_Cookies_{Cookies: convertLoginCookies(step.CookiesParams)}}
		l.show(row, step)
		return asking
	}
	l.fail(failedStep)
	return failed
}

// fail ends the login with a Failed row that says message. The caller holds l.mu.
func (l *login) fail(message string) {
	l.n++
	l.show(&corev1.LoginStep{Key: "failed#" + strconv.Itoa(l.n), Kind: &corev1.LoginStepKind{
		Kind: &corev1.LoginStepKind_Failed_{Failed: &corev1.LoginStepKind_Failed{Message: message}}}}, nil)
	l.over = true
	l.cancel()
}

// show makes row the login's row, and step the step it waits on values for, or nil. The caller holds l.mu.
func (l *login) show(row *corev1.LoginStep, step *bridgev2.LoginStep) {
	l.row, l.step = row, step
	close(l.changed)
	l.changed = make(chan struct{})
}

// end cancels the login: its row goes, and the goroutine that drives it ends the process once the connector's step
// returns. A login that is over already keeps its last row. unlink says the user ended it, so an account the
// connector links after all is unlinked; the core's Close keeps one.
func (l *login) end(unlink bool) {
	l.mu.Lock()
	if !l.over {
		l.over, l.unlink = true, unlink
		l.show(nil, nil)
	}
	l.mu.Unlock()
	l.cancel()
}

// read returns the login's rows, whether it is over, and the channel that closes at its next change.
func (l *login) read() ([]*corev1.LoginStep, bool, <-chan struct{}) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.row == nil {
		return nil, l.over, l.changed
	}
	return []*corev1.LoginStep{l.row}, l.over, l.changed
}

// displayTypes is what each of bridgev2's display types shows. A type missing here fails the login.
var displayTypes = map[bridgev2.LoginDisplayType]corev1.LoginDisplay{
	bridgev2.LoginDisplayTypeCode:    corev1.LoginDisplay_LOGIN_DISPLAY_CODE,
	bridgev2.LoginDisplayTypeQR:      corev1.LoginDisplay_LOGIN_DISPLAY_QR,
	bridgev2.LoginDisplayTypeNothing: corev1.LoginDisplay_LOGIN_DISPLAY_NOTHING,
	bridgev2.LoginDisplayTypeEmoji:   corev1.LoginDisplay_LOGIN_DISPLAY_EMOJI,
}

// fieldTypes is the keyboard each of bridgev2's field types picks; any other is text.
var fieldTypes = map[bridgev2.LoginInputFieldType]corev1.LoginFieldType{
	bridgev2.LoginInputFieldTypePhoneNumber: corev1.LoginFieldType_LOGIN_FIELD_TYPE_PHONE_NUMBER,
	bridgev2.LoginInputFieldTypeUsername:    corev1.LoginFieldType_LOGIN_FIELD_TYPE_USERNAME,
	bridgev2.LoginInputFieldTypePassword:    corev1.LoginFieldType_LOGIN_FIELD_TYPE_PASSWORD,
	bridgev2.LoginInputFieldTypeEmail:       corev1.LoginFieldType_LOGIN_FIELD_TYPE_EMAIL,
	bridgev2.LoginInputFieldType2FACode:     corev1.LoginFieldType_LOGIN_FIELD_TYPE_CODE,
	bridgev2.LoginInputFieldTypeSelect:      corev1.LoginFieldType_LOGIN_FIELD_TYPE_SELECT,
}

// convertLoginFields returns a user input step's fields as the apps draw them.
func convertLoginFields(in []bridgev2.LoginInputDataField) []*corev1.LoginField {
	out := make([]*corev1.LoginField, 0, len(in))
	for _, field := range in {
		kind, ok := fieldTypes[field.Type]
		if !ok {
			kind = corev1.LoginFieldType_LOGIN_FIELD_TYPE_TEXT
		}
		var options []*corev1.LoginOption
		for _, option := range field.Options {
			options = append(options, &corev1.LoginOption{Value: option})
		}
		out = append(out, &corev1.LoginField{Id: field.ID, Type: kind, Name: field.Name, Detail: field.Description,
			Pattern: field.Pattern, Optional: field.Optional, Options: options})
	}
	return out
}

// cookieSources is each of bridgev2's cookie field sources; a source of any other type is left out.
var cookieSources = map[bridgev2.LoginCookieFieldSourceType]corev1.LoginCookieSourceType{
	bridgev2.LoginCookieTypeCookie:        corev1.LoginCookieSourceType_LOGIN_COOKIE_SOURCE_TYPE_COOKIE,
	bridgev2.LoginCookieTypeLocalStorage:  corev1.LoginCookieSourceType_LOGIN_COOKIE_SOURCE_TYPE_LOCAL_STORAGE,
	bridgev2.LoginCookieTypeRequestHeader: corev1.LoginCookieSourceType_LOGIN_COOKIE_SOURCE_TYPE_REQUEST_HEADER,
	bridgev2.LoginCookieTypeRequestBody:   corev1.LoginCookieSourceType_LOGIN_COOKIE_SOURCE_TYPE_REQUEST_BODY,
	bridgev2.LoginCookieTypeSpecial:       corev1.LoginCookieSourceType_LOGIN_COOKIE_SOURCE_TYPE_SPECIAL,
}

// convertLoginCookies returns a cookies step as the apps draw it.
func convertLoginCookies(in *bridgev2.LoginCookiesParams) *corev1.LoginStepKind_Cookies {
	out := &corev1.LoginStepKind_Cookies{Url: in.URL, UserAgent: in.UserAgent, ExtractJs: in.ExtractJS,
		WaitForUrlPattern: in.WaitForURLPattern, Hidden: in.Hidden}
	for _, cookie := range in.InitialCookies {
		out.InitialCookies = append(out.InitialCookies, &corev1.LoginCookie{Name: cookie.Name, Value: cookie.Value,
			Domain: cookie.Domain, Path: cookie.Path, Secure: cookie.Secure, HttpOnly: cookie.HTTPOnly})
	}
	for _, field := range in.Fields {
		var sources []*corev1.LoginCookieSource
		for _, source := range field.Sources {
			if kind, ok := cookieSources[source.Type]; ok {
				sources = append(sources, &corev1.LoginCookieSource{Type: kind, Name: source.Name,
					RequestUrlRegex: source.RequestURLRegex, CookieDomain: source.CookieDomain})
			}
		}
		out.Fields = append(out.Fields, &corev1.LoginCookieField{Id: field.ID, Required: field.Required,
			Sources: sources, Pattern: field.Pattern})
	}
	return out
}
