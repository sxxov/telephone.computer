package mobile

import (
	"encoding/json"
	"errors"
	"regexp"
	"slices"
	"strings"

	"go.mau.fi/mautrix-meta/pkg/messagix/loginerrors"
	"maunium.net/go/mautrix/bridgev2"
)

// The Instagram and Messenger sign-in on the provider's own page (NU-13, C132).
// The app opens the provider's login page in a window inside the app; the
// person signs in on it, with whatever the provider asks for (password, a
// code, an approval in its app, a captcha). The connector then takes the
// cookies the window holds, on this phone, and gives them to mautrix-meta's
// own cookie login. No cookie, password or page content reaches the app's
// JavaScript, a log, a queue or a server.
//
// The window is Swift's or Kotlin's own web view, so only they can read its
// cookie jar, and a cookie the page marks HttpOnly (the session cookies are)
// is invisible to script. They implement CookieSource and hand it to the
// runtime when the app opens it.

// CookieSource is the cookie jar of the sign-in window, read by Swift or
// Kotlin. Both calls block until the platform answers, so neither may be made
// from the thread that runs the window.
type CookieSource interface {
	// ReadCookies returns the cookies the window would send to pageURL, only
	// those named in names (comma separated), as a JSON object of name to value.
	ReadCookies(pageURL, names string) (string, error)
	// ClearCookies removes everything the window stored: its cookies, caches
	// and local storage. A sign-in leaves nothing in it.
	ClearCookies() error
}

// SetCookieSource gives the runtime the sign-in window's cookie jar. The app
// sets it when it opens the connector; a runtime without one cannot sign in
// on a provider's page.
func (runtime *Runtime) SetCookieSource(source CookieSource) {
	runtime.mu.Lock()
	runtime.cookies = source
	runtime.mu.Unlock()
}

func (runtime *Runtime) cookieSource() CookieSource {
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	return runtime.cookies
}

// Bounds on what a cookie read may hand back: a session cookie is well under
// 4 KiB, and a jar has far fewer than 16 of the cookies a sign-in names.
const (
	maxWebCookieValue = 4096
	maxWebCookieReply = 64 * 1024
	maxWebPattern     = 512
	maxWebAgent       = 512
)

// metaWebFlow is the one reviewed shape of a network's cookie sign-in: the
// page, the registered domains the window may open, and the cookie names
// (mautrix-meta cookies.IGRequiredCookies, IGOptionalCookies and
// FBRequiredCookies; a test compares them with the pin).
type metaWebFlow struct {
	flowID string
	// page is the connector's sign-in address, and cookieDomain the domain its
	// cookies live on.
	page         string
	cookieDomain string
	domains      []string
	required     []string
	optional     []string
}

const metaCookiesStepID = "fi.mau.meta.cookies"

var metaWebFlows = map[string]metaWebFlow{
	"instagram": {
		flowID:       "instagram",
		page:         "https://www.instagram.com/accounts/login/",
		cookieDomain: "instagram.com",
		domains:      []string{"instagram.com", "facebook.com"},
		required:     []string{"sessionid", "csrftoken", "ds_user_id"},
		optional:     []string{"rur", "shbid", "shbts", "mid", "ig_did"},
	},
	"facebook_messenger": {
		flowID:       "messenger",
		page:         "https://www.messenger.com/?no_redirect=true",
		cookieDomain: "messenger.com",
		domains:      []string{"messenger.com", "facebook.com"},
		required:     []string{"xs", "c_user", "datr"},
	},
}

func metaWebFlowOf(network string) (metaWebFlow, bool) {
	flow, ok := metaWebFlows[network]
	return flow, ok
}

func (flow metaWebFlow) names() []string {
	return append(slices.Clone(flow.required), flow.optional...)
}

// inlineGroupSyntax finds a group that is not a plain `(?:` one (flags,
// lookarounds, named groups): a pattern both Go's regexp and a JavaScript
// RegExp read the same way has none.
var inlineGroupSyntax = regexp.MustCompile(`\(\?[^:]`)

func printable(value string) bool {
	for _, character := range value {
		if character < 0x20 || character > 0x7e {
			return false
		}
	}
	return true
}

// projectWebStep checks that a cookie step is the reviewed one and projects
// the page the window loads. The connector's own instructions are not shown:
// the app has its own words.
func projectWebStep(network string, step *bridgev2.LoginStep) (metaLoginStep, error) {
	flow, ok := metaWebFlowOf(network)
	if !ok || step == nil {
		return metaLoginStep{}, errors.New("no reviewed web sign-in for this network")
	}
	params := step.CookiesParams
	if step.Type != bridgev2.LoginStepTypeCookies || step.StepID != metaCookiesStepID || params == nil ||
		step.UserInputParams != nil || step.DisplayAndWaitParams != nil || step.ClientHTTPParams != nil ||
		step.WebAuthnParams != nil || step.CompleteParams != nil {
		return metaLoginStep{}, errors.New("unsupported Meta sign-in step")
	}
	if params.URL != flow.page || params.ExtractJS != "" || params.Hidden {
		return metaLoginStep{}, errors.New("Meta sign-in page differs from the reviewed one")
	}
	if err := checkWebFields(flow, params.Fields); err != nil {
		return metaLoginStep{}, err
	}
	pattern := params.WaitForURLPattern
	if len(pattern) == 0 || len(pattern) > maxWebPattern || !strings.HasPrefix(pattern, "^https://") ||
		!printable(pattern) || inlineGroupSyntax.MatchString(pattern) {
		return metaLoginStep{}, errors.New("Meta sign-in finish pattern is not reviewable")
	}
	if _, err := regexp.Compile(pattern); err != nil {
		return metaLoginStep{}, errors.New("Meta sign-in finish pattern does not compile")
	}
	if len(params.UserAgent) > maxWebAgent || !printable(params.UserAgent) {
		return metaLoginStep{}, errors.New("Meta sign-in browser identity exceeds bound")
	}
	page := &metaWebPage{Url: flow.page, FinishedPattern: pattern, Domains: slices.Clone(flow.domains)}
	if params.UserAgent != "" {
		agent := params.UserAgent
		page.UserAgent = &agent
	}
	return metaLoginStep{Status: "web_login_required", Web: page}, nil
}

// checkWebFields requires exactly the reviewed cookie fields: each a cookie of
// the flow's domain, required or not as reviewed, with no value pattern.
func checkWebFields(flow metaWebFlow, fields []bridgev2.LoginCookieField) error {
	if len(fields) != len(flow.required)+len(flow.optional) {
		return errors.New("Meta sign-in cookie list differs from the reviewed one")
	}
	seen := make(map[string]bool, len(fields))
	for _, field := range fields {
		isRequired := slices.Contains(flow.required, field.ID)
		if !isRequired && !slices.Contains(flow.optional, field.ID) || seen[field.ID] || field.Required != isRequired ||
			field.Pattern != "" || len(field.Sources) != 1 {
			return errors.New("Meta sign-in cookie field differs from the reviewed one")
		}
		source := field.Sources[0]
		if source.Type != bridgev2.LoginCookieTypeCookie || source.Name != field.ID ||
			source.CookieDomain != flow.cookieDomain || source.RequestURLRegex != "" {
			return errors.New("Meta sign-in cookie source differs from the reviewed one")
		}
		seen[field.ID] = true
	}
	return nil
}

var errWebCookies = errors.New("the sign-in window's cookies could not be read")

// readWebCookies reads the cookies the sign-in needs from the window, and
// reports whether every required one is there. Anything else the jar holds is
// dropped at once. The error carries no cookie text.
func readWebCookies(source CookieSource, flow metaWebFlow) (map[string]string, bool, error) {
	reply, err := source.ReadCookies(flow.page, strings.Join(flow.names(), ","))
	if err != nil || len(reply) > maxWebCookieReply {
		return nil, false, errWebCookies
	}
	var all map[string]string
	if json.Unmarshal([]byte(reply), &all) != nil {
		return nil, false, errWebCookies
	}
	kept := make(map[string]string, len(all))
	for _, name := range flow.names() {
		value := all[name]
		if len(value) > maxWebCookieValue {
			return nil, false, errWebCookies
		}
		if value != "" {
			kept[name] = value
		}
	}
	for key := range all {
		delete(all, key)
	}
	for _, name := range flow.required {
		if kept[name] == "" {
			return kept, false, nil
		}
	}
	return kept, true, nil
}

// anyRespError reports whether any typed refusal in err's chain satisfies is.
func anyRespError(err error, is func(bridgev2.RespError) bool) bool {
	if err == nil {
		return false
	}
	if response, ok := err.(bridgev2.RespError); ok && is(response) {
		return true
	}
	switch wrapped := err.(type) {
	case interface{ Unwrap() []error }:
		for _, inner := range wrapped.Unwrap() {
			if anyRespError(inner, is) {
				return true
			}
		}
	case interface{ Unwrap() error }:
		return anyRespError(wrapped.Unwrap(), is)
	}
	return false
}

// metaFailureCode is what a failed cookie sign-in tells the app: the
// source's own typed refusals, never its text. A checkpoint, challenge or
// consent request or a suspended account needs the official app or site
// first; the connector then stops without trying again (C130).
func metaFailureCode(err error) string {
	if anyRespError(err, func(response bridgev2.RespError) bool {
		return slices.Contains([]string{
			loginerrors.Checkpoint.ErrCode, loginerrors.Challenge.ErrCode, loginerrors.Consent.ErrCode,
			loginerrors.AccountSuspended.ErrCode,
		}, response.ErrCode)
	}) {
		return "checkpoint"
	}
	if anyRespError(err, func(response bridgev2.RespError) bool {
		return response.ErrCode == loginerrors.RateLimited.ErrCode || response.StatusCode == 429
	}) {
		return "rate_limited"
	}
	return "source_login_failed"
}
