package account

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/logging"
)

// loginLife bounds a login in progress, as bridgev2's provisioning bounds one: a login still unfinished this long after
// it started fails.
const loginLife = 30 * time.Minute

// What a Failed row says when the core ends a login itself, rather than the connector with a message of its own.
const (
	failedTimeout = "The login took too long. Start again."
	failedPasskey = "This account asks for a passkey, which this app cannot use yet."
	failedStep    = "The network asked for a step this app cannot show."
	failedNetwork = "The network could not link the account. Start again."
)

// linkRun is one login in progress: bridgev2's login process for a flow, which one goroutine runs (run), so the
// process is never called from two at once.
type linkRun struct {
	key, flow string
	network   string // the connector's network id, which names the account the login links
	bridge    *bridgev2.Bridge
	process   bridgev2.LoginProcess
	ctx       context.Context // ends when the login is canceled or its time runs out
	cancel    context.CancelFunc
	// submitted takes the answer SubmitLoginStep accepted for the current step, to the goroutine that drives the login.
	submitted chan linkAnswer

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

// makeLinkRun makes the run of process, a login on flow through the connector of network over br, whose time runs out
// loginLife after it starts unless the bridge stops first, when ctx ends.
func makeLinkRun(ctx context.Context, flow, network string, br *bridgev2.Bridge, process bridgev2.LoginProcess) *linkRun {
	ctx, cancel := context.WithTimeout(ctx, loginLife)
	return &linkRun{key: rand.Text(), flow: flow, network: network, bridge: br, process: process, ctx: ctx,
		cancel: cancel, submitted: make(chan linkAnswer, 1), changed: make(chan struct{})}
}

// run runs the login's process on this goroutine alone, from its first step to its last: it waits with the
// connector while a step displays something, takes the values SubmitLoginStep accepts while a step asks for them,
// and ends the process once the login fails or is canceled. Every error the connector returns ends the login, as
// bridgev2's provisioning treats them, and log says so.
func (r *linkRun) run(log *slog.Logger) {
	var step *bridgev2.LoginStep
	var err error
	if params, ok := r.process.(bridgev2.LoginProcessWithParams); ok {
		step, err = params.StartWithParams(r.ctx, bridgev2.LoginStartParams{})
	} else {
		step, err = r.process.Start(r.ctx)
	}
	for {
		switch r.advanceStep(step, err) {
		case waiting:
			step, err = r.process.(bridgev2.LoginProcessDisplayAndWait).Wait(r.ctx)
		case asking:
			select {
			case answer := <-r.submitted:
				step, err = r.submit(answer)
			case <-r.ctx.Done():
				step, err = nil, r.ctx.Err()
			}
		case failed:
			log.WarnContext(r.ctx, "a login failed", logging.Attr.LogErrClass(err))
			r.process.Cancel()
			return
		case canceled:
			r.process.Cancel()
			return
		case unlinking:
			// The connector linked the account after the user canceled the login: log it out through bridgev2,
			// which forgets the device. The chats it wrote meanwhile stay until the core's Logout erases them too.
			ul := step.CompleteParams.UserLogin
			if ul == nil {
				ul = r.bridge.GetCachedUserLoginByID(step.CompleteParams.UserLoginID)
			}
			if ul != nil {
				ul.Logout(context.WithoutCancel(r.ctx))
			}
			return
		case completed:
			return
		}
	}
}

// submit hands the accepted answer to the connector, as the kind of step it answered, unless the login ended since
// SubmitLoginStep accepted it: a canceled login gives the connector nothing.
func (r *linkRun) submit(answer linkAnswer) (*bridgev2.LoginStep, error) {
	r.mu.Lock()
	over := r.over
	r.mu.Unlock()
	if over {
		return nil, context.Canceled
	}
	if answer.cookies {
		if process, ok := r.process.(bridgev2.LoginProcessCookies); ok {
			return process.SubmitCookies(r.ctx, answer.values)
		}
	} else if process, ok := r.process.(bridgev2.LoginProcessUserInput); ok {
		return process.SubmitUserInput(r.ctx, answer.values)
	}
	return nil, errNoLoginAnswer
}

// errNoLoginAnswer fails a login whose process cannot take the answer to the step it gave, which advanceStep never shows.
var errNoLoginAnswer = errors.New("login: the process cannot take its step's answer")

// runNext is what the login does after the connector gave step, or err.
type runNext int

const (
	waiting   runNext = iota // the step displays something while the connector waits for the network
	asking                   // the step asks for values, which SubmitLoginStep gives
	completed                // the login linked an account
	failed                   // the login failed, and its process ends
	canceled                 // the login was canceled or the core closes, and its process ends
	unlinking                // the connector linked an account after the user canceled the login, which unlinks it
)

// advanceStep shows what the connector gave, and says what the login does next. A step whose type the apps do not
// draw, or that the process cannot answer, fails the login, never the core.
//
// A complete step means the connector has linked the account already, so it wins over everything else that ended the
// login meanwhile: the login's time running out shows it as bridgev2's provisioning still returns it, and the core's
// Close keeps the account. Only a user who canceled the login, or started its flow again, has it unlinked.
func (r *linkRun) advanceStep(step *bridgev2.LoginStep, err error) runNext {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err == nil && step != nil && step.Type == bridgev2.LoginStepTypeComplete && step.CompleteParams != nil {
		switch {
		case r.over && r.unlink:
			return unlinking
		case r.over:
			return completed
		}
		r.n++
		r.showRow(&corev1.LoginStep{Key: step.StepID + "#" + strconv.Itoa(r.n), Instructions: step.Instructions,
			Kind: &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_Complete_{Complete: &corev1.LoginStepKind_Complete{
				AccountKey: canon.FormatAccountKey(r.network, string(step.CompleteParams.UserLoginID))}}}}, nil)
		r.over = true
		r.cancel()
		return completed
	}
	switch {
	case r.over:
		return canceled
	case errors.Is(r.ctx.Err(), context.DeadlineExceeded):
		r.fail(failedTimeout)
		return failed
	case r.ctx.Err() != nil:
		return canceled
	case err != nil:
		var said bridgev2.RespError
		if errors.As(err, &said) && said.Err != "" {
			r.fail(said.Err)
		} else {
			r.fail(failedNetwork)
		}
		return failed
	case step == nil:
		r.fail(failedNetwork)
		return failed
	}
	r.n++
	row := &corev1.LoginStep{Key: step.StepID + "#" + strconv.Itoa(r.n), Instructions: step.Instructions}
	switch _, displays := r.process.(bridgev2.LoginProcessDisplayAndWait); {
	case step.Type == bridgev2.LoginStepTypeWebAuthn:
		r.fail(failedPasskey)
		return failed
	case step.Type == bridgev2.LoginStepTypeDisplayAndWait && step.DisplayAndWaitParams != nil && displays:
		display, ok := displayTypes[step.DisplayAndWaitParams.Type]
		if !ok {
			break
		}
		row.Kind = &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_DisplayAndWait_{
			DisplayAndWait: &corev1.LoginStepKind_DisplayAndWait{Display: display,
				Data: step.DisplayAndWaitParams.Data}}}
		r.showRow(row, nil)
		return waiting
	case step.Type == bridgev2.LoginStepTypeUserInput && step.UserInputParams != nil:
		if _, ok := r.process.(bridgev2.LoginProcessUserInput); !ok {
			break
		}
		row.Kind = &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_UserInput_{
			UserInput: &corev1.LoginStepKind_UserInput{Fields: convertLoginFields(step.UserInputParams.Fields)}}}
		r.showRow(row, step)
		return asking
	case step.Type == bridgev2.LoginStepTypeCookies && step.CookiesParams != nil:
		if _, ok := r.process.(bridgev2.LoginProcessCookies); !ok {
			break
		}
		row.Kind = &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_Cookies_{Cookies: convertLoginCookies(step.CookiesParams)}}
		r.showRow(row, step)
		return asking
	}
	r.fail(failedStep)
	return failed
}

// fail ends the login with a Failed row that says message. The caller holds r.mu.
func (r *linkRun) fail(message string) {
	r.n++
	r.showRow(&corev1.LoginStep{Key: "failed#" + strconv.Itoa(r.n), Kind: &corev1.LoginStepKind{
		Kind: &corev1.LoginStepKind_Failed_{Failed: &corev1.LoginStepKind_Failed{Message: message}}}}, nil)
	r.over = true
	r.cancel()
}

// showRow makes row the login's row, and step the step it waits on values for, or nil. The caller holds r.mu.
func (r *linkRun) showRow(row *corev1.LoginStep, step *bridgev2.LoginStep) {
	r.row, r.step = row, step
	close(r.changed)
	r.changed = make(chan struct{})
}

// end cancels the login: its row goes, and the goroutine that drives it ends the process once the connector's step
// returns. A login that is over already keeps its last row. unlink says the user ended it, so an account the
// connector links after all is unlinked; the core's Close keeps one.
func (r *linkRun) end(unlink bool) {
	r.mu.Lock()
	if !r.over {
		r.over, r.unlink = true, unlink
		r.showRow(nil, nil)
	}
	r.mu.Unlock()
	r.cancel()
}

// readRows returns the login's rows, whether it is over, and the channel that closes at its next change.
func (r *linkRun) readRows() ([]*corev1.LoginStep, bool, <-chan struct{}) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.row == nil {
		return nil, r.over, r.changed
	}
	return []*corev1.LoginStep{r.row}, r.over, r.changed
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
