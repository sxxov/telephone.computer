package mobile

import (
	"context"
	"errors"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
)

// WhatsApp phone pairing waits (C131). Each step of the login has a budget,
// and a step that outlasts it fails the attempt with a code the app turns into
// words, instead of waiting for ever and leaving the attempt occupied. The
// app bounds the same steps a few seconds later (src/limits.ts, PAIRING_*), in
// case this side never answered.

// whatsAppPrepareBudget: creating the login and reaching "needs a number" is
// local work, a second at most on a healthy phone; fifteen seconds covers a
// phone that is busy opening its databases.
const whatsAppPrepareBudget = 15 * time.Second

// whatsAppNumberBudget: the app sends the number right after it sees the
// attempt ask for it, so a minute with none means the app is gone; the
// attempt ends and a new one can start.
const whatsAppNumberBudget = time.Minute

// whatsAppCodeRequestBudget: connecting to WhatsApp and asking for the code.
// The connector library itself allows 30 s to connect and 30 s for the code;
// 45 s is long enough for a slow mobile connection and short enough that the
// person is told within a minute that WhatsApp is not answering.
const whatsAppCodeRequestBudget = 45 * time.Second

// whatsAppLinkBudget: the code on screen counts down from three minutes
// (WHATSAPP_PAIRING_CODE_DISPLAY_MS); the app ends the attempt when it
// reaches zero, and this is the backstop for an app that cannot (killed, or
// suspended in WhatsApp): the display bound plus fifteen seconds.
const whatsAppLinkBudget = 3*time.Minute + 15*time.Second

// pairingBudgets are the four budgets above; a test shortens them.
type pairingBudgets struct {
	prepare     time.Duration
	number      time.Duration
	codeRequest time.Duration
	link        time.Duration
}

func defaultPairingBudgets() pairingBudgets {
	return pairingBudgets{
		prepare:     whatsAppPrepareBudget,
		number:      whatsAppNumberBudget,
		codeRequest: whatsAppCodeRequestBudget,
		link:        whatsAppLinkBudget,
	}
}

// loginStep returns the context one step of the login runs under: the
// attempt's own context, which also ends at the step's budget.
func loginStep(ctx context.Context, budget time.Duration) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, budget)
}

// ranOut reports that a step ended because it ran out of time: its context
// reached the budget, or the call gave up on a wait of its own (the connector
// library bounds its connection wait). A step the attempt's cancel ended is
// not this; the caller checks the attempt's context first.
func ranOut(step context.Context, err error) bool {
	return errors.Is(step.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded)
}

// pairingBudgets are this connector's step budgets: the defaults unless a test
// set shorter ones.
func (runtime *Runtime) pairingBudgets() pairingBudgets {
	if runtime.pairing == (pairingBudgets{}) {
		return defaultPairingBudgets()
	}
	return runtime.pairing
}

// awaitWhatsAppNumber waits for the app to send the number the attempt asked
// for. It reports false when the attempt ended or the budget ran out.
func awaitWhatsAppNumber(ctx context.Context, attempt *whatsAppLoginAttempt, budget time.Duration) (string, bool) {
	timer := time.NewTimer(budget)
	defer timer.Stop()
	select {
	case number := <-attempt.phoneNumber:
		return number, true
	case <-ctx.Done():
		return "", false
	case <-timer.C:
		return "", false
	}
}

// whatsAppFailureCode is the login failure code for an error the connector
// library gave on purpose (a number it will not take, WhatsApp rate limiting,
// its own login timeout, a dropped connection); known is false for any other
// error, which the caller reports as a failed login. The number errors only
// come from the step that sends the number.
func whatsAppFailureCode(err error, sendingNumber bool) (code string, known bool) {
	var sourceError bridgev2.RespError
	if !errors.As(err, &sourceError) {
		return "", false
	}
	switch sourceError.ErrCode {
	case wa.ErrPhoneNumberTooShort.ErrCode, wa.ErrPhoneNumberIsNotInternational.ErrCode:
		return "invalid_phone_number", sendingNumber
	case wa.ErrRateLimitedByWhatsApp.ErrCode:
		return "rate_limited", sendingNumber
	case wa.ErrLoginTimeout.ErrCode:
		return "source_timeout", true
	case wa.ErrUnexpectedDisconnect.ErrCode:
		return "source_disconnected", true
	}
	return "", false
}
