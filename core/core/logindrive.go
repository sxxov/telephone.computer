package core

import (
	"context"
	"errors"
	"strconv"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/chatkey"
	"telephone.computer/shared/logging"
)

// drive runs the login's process on this goroutine alone, from its first step to its last: it waits with the
// connector while a step displays something, takes the values SubmitLoginStep accepts while a step asks for them,
// and ends the process once the login fails or is canceled. Every error the connector returns ends the login, as
// bridgev2's provisioning treats them.
func (c *Core) drive(l *login) {
	defer c.logins.driving.Done()
	var step *bridgev2.LoginStep
	var err error
	if params, ok := l.process.(bridgev2.LoginProcessWithParams); ok {
		step, err = params.StartWithParams(l.ctx, bridgev2.LoginStartParams{})
	} else {
		step, err = l.process.Start(l.ctx)
	}
	for {
		switch l.next(step, err) {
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
			c.log.WarnContext(l.ctx, "a login failed", logging.Attr.ErrClass(err))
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
	return nil, errNoAnswer
}

// errNoAnswer fails a login whose process cannot take the answer to the step it gave, which next never shows.
var errNoAnswer = errors.New("login: the process cannot take its step's answer")

// next is what the login does after the connector gave step, or err.
type next int

const (
	waiting   next = iota // the step displays something while the connector waits for the network
	asking                // the step asks for values, which SubmitLoginStep gives
	completed             // the login linked an account
	failed                // the login failed, and its process ends
	canceled              // the login was canceled or the core closes, and its process ends
	unlinking             // the connector linked an account after the user canceled the login, which unlinks it
)

// next shows what the connector gave, and says what the login does next. A step whose type the apps do not draw, or
// that the process cannot answer, fails the login, never the core.
//
// A complete step means the connector has linked the account already, so it wins over everything else that ended the
// login meanwhile: the login's time running out shows it as bridgev2's provisioning still returns it, and the core's
// Close keeps the account. Only a user who canceled the login, or started its flow again, has it unlinked.
func (l *login) next(step *bridgev2.LoginStep, err error) next {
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
				AccountKey: chatkey.AccountKey(l.network, string(step.CompleteParams.UserLoginID))}}}}, nil)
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
			UserInput: &corev1.LoginStepKind_UserInput{Fields: fields(step.UserInputParams.Fields)}}}
		l.show(row, step)
		return asking
	case step.Type == bridgev2.LoginStepTypeCookies && step.CookiesParams != nil:
		if _, ok := l.process.(bridgev2.LoginProcessCookies); !ok {
			break
		}
		row.Kind = &corev1.LoginStepKind{Kind: &corev1.LoginStepKind_Cookies_{Cookies: cookies(step.CookiesParams)}}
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

// current is the login's rows, whether it is over, and the channel that closes at its next change.
func (l *login) current() ([]*corev1.LoginStep, bool, <-chan struct{}) {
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

// fields is a user input step's fields as the apps draw them.
func fields(in []bridgev2.LoginInputDataField) []*corev1.LoginField {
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

// cookies is a cookies step as the apps draw it.
func cookies(in *bridgev2.LoginCookiesParams) *corev1.LoginStepKind_Cookies {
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
