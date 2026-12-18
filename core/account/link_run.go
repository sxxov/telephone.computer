package account

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"strconv"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/logging"
)

// linkLife bounds a link in progress, as bridgev2's provisioning bounds one: a link still unfinished this long after
// it started fails.
const linkLife = 30 * time.Minute

// What a Failed row says when the core ends a link itself, rather than the connector with a message of its own.
const (
	failedTimeout = "Linking took too long. Start again."
	failedPasskey = "This account asks for a passkey, which this app cannot use yet."
	failedStep    = "The network asked for a step this app cannot show."
	failedNetwork = "The network could not link the account. Start again."

	failedRelinkGone        = "This account is no longer on this phone. Link it as a new account."
	failedRelinkLinked      = "This account is still linked, so there is nothing to link again."
	failedRelinkPaused      = "The network has paused this account for now. It comes back on its own."
	failedRelinkUnsupported = "This network cannot link an account again in place."
)

// linkRun is one link in progress: bridgev2's login process for a flow, which one goroutine runs (run), so the
// process is never called from two at once.
type linkRun struct {
	key, flow string
	// relink is the key of the signed-out account the link replaces, or "" for a new account.
	relink string
	// relinked is the login the relink started on, once start found it, so only a link that completes as that login
	// keeps it after the user canceled.
	relinked networkid.UserLoginID
	network  string // the connector's network id, which names the account it links
	bridge   *bridgev2.Bridge
	database *sql.DB
	store    *store.Store // core.sqlite, which an account the user unlinked is erased from
	process  bridgev2.LoginProcess
	ctx      context.Context // ends when the link is canceled or its time runs out
	cancel   context.CancelFunc
	// submitted takes the answer SubmitLinkStep accepted for the current step, to the goroutine that drives the link.
	submitted chan linkAnswer

	mu sync.Mutex
	n  int // the steps the connector has given, which mints each row's key
	// row is the row ObserveLink shows: the current step, or the last; nil before the first and once canceled.
	row  *corev1.LinkStep
	step *bridgev2.LoginStep // the connector's step that row shows while it waits for the user's input
	over bool                // set once the link completed, failed or was canceled
	// unlink is set when the user ended the link, by canceling it or starting its flow again.
	unlink bool
	// changed closes when row or over changes, and is then replaced.
	changed chan struct{}
}

// makeLinkRun binds the run to the bridge's lifetime. It keeps both stores in case the user cancels as the link completes.
func makeLinkRun(ctx context.Context, flow, relink, network string, br *bridgev2.Bridge, db *sql.DB,
	st *store.Store, process bridgev2.LoginProcess,
) *linkRun {
	ctx, cancel := context.WithTimeout(ctx, linkLife)
	return &linkRun{key: rand.Text(), flow: flow, relink: relink, network: network, bridge: br, database: db, store: st,
		process: process, ctx: ctx, cancel: cancel, submitted: make(chan linkAnswer, 1), changed: make(chan struct{})}
}

// run runs the link's process on this goroutine alone, from its first step to its last: it waits with the connector
// while a step displays something, takes the values SubmitLinkStep accepts while a step asks for them, and ends the
// process once the link fails or is canceled. Every error the connector returns ends the link, as bridgev2's
// provisioning treats them, and the service's log says so.
func (r *linkRun) run(s *Service) {
	step, err := r.start()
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
			s.log.WarnContext(r.ctx, "a link failed", logging.Attr.LogErrClass(err))
			r.process.Cancel()
			return
		case canceled:
			r.process.Cancel()
			return
		case unlinking:
			// The connector linked the account after the user canceled the link, so it goes as any unlinked account goes,
			// with what it wrote meanwhile. The link's own context has ended by now.
			login := findCompletedLogin(step)
			if _, err := s.unlinkAccount(context.WithoutCancel(r.ctx), r.bridge, r.database, r.store, login); err != nil {
				s.log.ErrorContext(r.ctx, "a late link was not erased", logging.Attr.LogErrClass(err))
			}
			return
		case completed:
			// The account is recorded now, not at its login's first report, so accounts list in the order they were
			// linked (ObserveSyncStatus). The link's own context has ended by now.
			err := bridge.RecordLinkedAccount(context.WithoutCancel(r.ctx), r.bridge, findCompletedLogin(step))
			if err != nil {
				s.log.ErrorContext(r.ctx, "a linked account was not recorded", logging.Attr.LogErrClass(err))
			}
			if r.relink != "" {
				// The network's sign-out deleted the old device's keys, but the WAL keeps frames of them until it is
				// truncated.
				if err := store.CheckpointNetworkWAL(context.WithoutCancel(r.ctx), r.database); err != nil {
					s.log.ErrorContext(r.ctx, "a relink left the old device's frames", logging.Attr.LogErrClass(err))
				}
			}
			return
		}
	}
}

// findCompletedLogin returns the login a complete step linked: a connector names it by the login, its id or both.
func findCompletedLogin(step *bridgev2.LoginStep) networkid.UserLoginID {
	if ul := step.CompleteParams.UserLogin; ul != nil {
		return ul.ID
	}
	return step.CompleteParams.UserLoginID
}

// start starts the link's process: afresh, or on the account it relinks. A relink starts only on an account whose
// last state asks the user to log in again, which bridgev2 fills in for bad credentials that name no other action, and
// only through a process that implements LoginProcessWithOverride; any other fails with the core's own words before the
// connector is called. Bad credentials that ask for something else, as a temporary ban asks for a restart, keep their
// device, so the network has paused the account rather than signed it out.
func (r *linkRun) start() (*bridgev2.LoginStep, error) {
	var old *bridgev2.UserLogin
	if r.relink != "" {
		old = bridge.FindLogin(r.bridge, r.relink)
		overrides, ok := r.process.(bridgev2.LoginProcessWithOverride)
		var last status.BridgeState
		if old != nil {
			last = old.BridgeState.GetPrev()
		}
		switch {
		case old == nil:
			return nil, bridgev2.RespError{Err: failedRelinkGone}
		case last.StateEvent == status.StateBadCredentials && last.UserAction != status.UserActionRelogin:
			return nil, bridgev2.RespError{Err: failedRelinkPaused}
		case last.UserAction != status.UserActionRelogin:
			return nil, bridgev2.RespError{Err: failedRelinkLinked}
		case !ok:
			return nil, bridgev2.RespError{Err: failedRelinkUnsupported}
		}
		r.relinked = old.ID
		if _, params := r.process.(bridgev2.LoginProcessWithParams); !params {
			return overrides.StartWithOverride(r.ctx, old)
		}
	}
	if params, ok := r.process.(bridgev2.LoginProcessWithParams); ok {
		return params.StartWithParams(r.ctx, bridgev2.LoginStartParams{Override: old})
	}
	return r.process.Start(r.ctx)
}

// submit hands the accepted answer to the connector, as the kind of step it answered, unless the link ended since
// SubmitLinkStep accepted it: a canceled link gives the connector nothing.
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
	return nil, errNoLinkAnswer
}

// errNoLinkAnswer fails a link whose process cannot take the answer to the step it gave, which advanceStep never
// shows.
var errNoLinkAnswer = errors.New("link: the process cannot take its step's answer")

// runNext is what the link does after the connector gave step, or err.
type runNext int

const (
	waiting   runNext = iota // the step displays something while the connector waits for the network
	asking                   // the step asks for values, which SubmitLinkStep gives
	completed                // the link linked an account
	failed                   // the link failed, and its process ends
	canceled                 // the link was canceled or the core closes, and its process ends
	unlinking                // the connector linked an account after the user canceled the link, which unlinks it
)

// advanceStep shows what the connector gave, and says what the link does next. A step whose type the apps do not
// draw, or that the process cannot answer, fails the link, never the core.
//
// A complete step means the connector has linked the account already, so it wins over everything else that ended the
// link meanwhile: the link's time running out shows it as bridgev2's provisioning still returns it, and the core's
// Close keeps the account. Only a user who canceled the link, or started its flow again, has it unlinked, unless it
// completed as the account it relinks, which was the user's before, with its chats.
func (r *linkRun) advanceStep(step *bridgev2.LoginStep, err error) runNext {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err == nil && step != nil && step.Type == bridgev2.LoginStepTypeComplete && step.CompleteParams != nil {
		switch {
		case r.over && r.unlink && (r.relinked == "" || step.CompleteParams.UserLoginID != r.relinked):
			return unlinking
		case r.over:
			return completed
		}
		r.n++
		r.showRow(&corev1.LinkStep{Key: step.StepID + "#" + strconv.Itoa(r.n), Instructions: step.Instructions.String(),
			Kind: &corev1.LinkStepKind{Kind: &corev1.LinkStepKind_Complete_{Complete: &corev1.LinkStepKind_Complete{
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
	row := &corev1.LinkStep{Key: step.StepID + "#" + strconv.Itoa(r.n), Instructions: step.Instructions.String()}
	switch _, displays := r.process.(bridgev2.LoginProcessDisplayAndWait); {
	case step.Type == bridgev2.LoginStepTypeWebAuthn:
		r.fail(failedPasskey)
		return failed
	case step.Type == bridgev2.LoginStepTypeDisplayAndWait && step.DisplayAndWaitParams != nil && displays:
		display, ok := displayTypes[step.DisplayAndWaitParams.Type]
		if !ok {
			break
		}
		row.Kind = &corev1.LinkStepKind{Kind: &corev1.LinkStepKind_DisplayAndWait_{
			DisplayAndWait: &corev1.LinkStepKind_DisplayAndWait{Display: display,
				Data: step.DisplayAndWaitParams.Data}}}
		r.showRow(row, nil)
		return waiting
	case step.Type == bridgev2.LoginStepTypeUserInput && step.UserInputParams != nil:
		if _, ok := r.process.(bridgev2.LoginProcessUserInput); !ok {
			break
		}
		row.Kind = &corev1.LinkStepKind{Kind: &corev1.LinkStepKind_UserInput_{
			UserInput: &corev1.LinkStepKind_UserInput{Fields: convertLinkFields(step.UserInputParams.Fields)}}}
		r.showRow(row, step)
		return asking
	case step.Type == bridgev2.LoginStepTypeCookies && step.CookiesParams != nil:
		if _, ok := r.process.(bridgev2.LoginProcessCookies); !ok {
			break
		}
		row.Kind = &corev1.LinkStepKind{Kind: &corev1.LinkStepKind_Cookies_{
			Cookies: convertLinkCookies(step.CookiesParams)}}
		r.showRow(row, step)
		return asking
	}
	r.fail(failedStep)
	return failed
}

// fail ends the link with a Failed row that says message. The caller holds r.mu.
func (r *linkRun) fail(message string) {
	r.n++
	r.showRow(&corev1.LinkStep{Key: "failed#" + strconv.Itoa(r.n), Kind: &corev1.LinkStepKind{
		Kind: &corev1.LinkStepKind_Failed_{Failed: &corev1.LinkStepKind_Failed{Message: message}}}}, nil)
	r.over = true
	r.cancel()
}

// showRow makes row the link's row, and step the step it waits on values for, or nil. The caller holds r.mu.
func (r *linkRun) showRow(row *corev1.LinkStep, step *bridgev2.LoginStep) {
	r.row, r.step = row, step
	close(r.changed)
	r.changed = make(chan struct{})
}

// end cancels the link: its row goes, and the goroutine that drives it ends the process once the connector's step
// returns. A link that is over already keeps its last row. unlink says the user ended it, so an account the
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

// readRows returns the link's rows, whether it is over, and the channel that closes at its next change.
func (r *linkRun) readRows() ([]*corev1.LinkStep, bool, <-chan struct{}) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.row == nil {
		return nil, r.over, r.changed
	}
	return []*corev1.LinkStep{r.row}, r.over, r.changed
}

// displayTypes is what each of bridgev2's display types shows. A type missing here fails the link.
var displayTypes = map[bridgev2.LoginDisplayType]corev1.LinkDisplay{
	bridgev2.LoginDisplayTypeCode:    corev1.LinkDisplay_LINK_DISPLAY_CODE,
	bridgev2.LoginDisplayTypeQR:      corev1.LinkDisplay_LINK_DISPLAY_QR,
	bridgev2.LoginDisplayTypeNothing: corev1.LinkDisplay_LINK_DISPLAY_NOTHING,
	bridgev2.LoginDisplayTypeEmoji:   corev1.LinkDisplay_LINK_DISPLAY_EMOJI,
}

// fieldTypes is the keyboard each of bridgev2's field types picks; any other is text.
var fieldTypes = map[bridgev2.LoginInputFieldType]corev1.LinkFieldType{
	bridgev2.LoginInputFieldTypePhoneNumber: corev1.LinkFieldType_LINK_FIELD_TYPE_PHONE_NUMBER,
	bridgev2.LoginInputFieldTypeUsername:    corev1.LinkFieldType_LINK_FIELD_TYPE_USERNAME,
	bridgev2.LoginInputFieldTypePassword:    corev1.LinkFieldType_LINK_FIELD_TYPE_PASSWORD,
	bridgev2.LoginInputFieldTypeEmail:       corev1.LinkFieldType_LINK_FIELD_TYPE_EMAIL,
	bridgev2.LoginInputFieldType2FACode:     corev1.LinkFieldType_LINK_FIELD_TYPE_CODE,
	bridgev2.LoginInputFieldTypeSelect:      corev1.LinkFieldType_LINK_FIELD_TYPE_SELECT,
}

func convertLinkFields(in []bridgev2.LoginInputDataField) []*corev1.LinkField {
	out := make([]*corev1.LinkField, 0, len(in))
	for _, field := range in {
		kind, ok := fieldTypes[field.Type]
		if !ok {
			kind = corev1.LinkFieldType_LINK_FIELD_TYPE_TEXT
		}
		var options []*corev1.LinkOption
		for _, option := range field.Options {
			options = append(options, &corev1.LinkOption{Value: option.Value})
		}
		out = append(out, &corev1.LinkField{Id: field.ID, Type: kind, Name: field.Name.String(), Detail: field.Description.String(),
			Pattern: field.Pattern, Optional: field.Optional, Options: options})
	}
	return out
}

// cookieSources is each of bridgev2's cookie field sources; a source of any other type is left out.
var cookieSources = map[bridgev2.LoginCookieFieldSourceType]corev1.LinkCookieSourceType{
	bridgev2.LoginCookieTypeCookie:        corev1.LinkCookieSourceType_LINK_COOKIE_SOURCE_TYPE_COOKIE,
	bridgev2.LoginCookieTypeLocalStorage:  corev1.LinkCookieSourceType_LINK_COOKIE_SOURCE_TYPE_LOCAL_STORAGE,
	bridgev2.LoginCookieTypeRequestHeader: corev1.LinkCookieSourceType_LINK_COOKIE_SOURCE_TYPE_REQUEST_HEADER,
	bridgev2.LoginCookieTypeRequestBody:   corev1.LinkCookieSourceType_LINK_COOKIE_SOURCE_TYPE_REQUEST_BODY,
	bridgev2.LoginCookieTypeSpecial:       corev1.LinkCookieSourceType_LINK_COOKIE_SOURCE_TYPE_SPECIAL,
}

func convertLinkCookies(in *bridgev2.LoginCookiesParams) *corev1.LinkStepKind_Cookies {
	out := &corev1.LinkStepKind_Cookies{Url: in.URL, UserAgent: in.UserAgent, ExtractJs: in.ExtractJS,
		WaitForUrlPattern: in.WaitForURLPattern, Hidden: in.Hidden}
	for _, cookie := range in.InitialCookies {
		out.InitialCookies = append(out.InitialCookies, &corev1.LinkCookie{Name: cookie.Name, Value: cookie.Value,
			Domain: cookie.Domain, Path: cookie.Path, Secure: cookie.Secure, HttpOnly: cookie.HTTPOnly})
	}
	for _, field := range in.Fields {
		var sources []*corev1.LinkCookieSource
		for _, source := range field.Sources {
			if kind, ok := cookieSources[source.Type]; ok {
				sources = append(sources, &corev1.LinkCookieSource{Type: kind, Name: source.Name,
					RequestUrlRegex: source.RequestURLRegex, CookieDomain: source.CookieDomain})
			}
		}
		out.Fields = append(out.Fields, &corev1.LinkCookieField{Id: field.ID, Required: field.Required,
			Sources: sources, Pattern: field.Pattern})
	}
	return out
}
