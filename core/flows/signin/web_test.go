package signin_test

import (
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"testing/synctest"

	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/google"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
)

const (
	iosClientID    = "fixture.apps.googleusercontent.com"
	callbackScheme = "com.googleusercontent.apps.fixture"
	callbackURI    = callbackScheme + ":/oauth2callback"
	webCode        = "code-" + sink.Sentinel
	// The stub serves a compact JWT and our server stub accepts its synthetic signature.
	webToken = "eyJhbGciOiJSUzI1NiJ9.eyJnaXZlbl9uYW1lIjoiRml4dHVyZSJ9." + sink.Sentinel
)

func TestAGoogleWebSignInExchangesTheCodeAndStartsTheSession(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var authorization url.Values
		signedIn, err := backend.AnswerSignIn(sessionToken)
		if err != nil {
			t.Fatal(err)
		}
		transport := stub.New(t, expectWebCode(&authorization, answerWithWebToken(t)), backend.ExpectSignIn(
			func(req *apiv1.SignInRequest) error {
				if req.GetProvider() != apiv1.Provider_PROVIDER_GOOGLE || req.GetIdToken() != webToken ||
					digest.Sum(digest.SignInNonce, req.GetNonce()) != authorization.Get("nonce") ||
					req.GetDevice().GetModel() != device.GetModel() || req.GetDevice().GetPlatform() != described.GetPlatform() {
					return errors.New("SignIn did not carry Google's token, the nonce and the device")
				}
				return nil
			}, signedIn)).Transport
		keychain := app.NewKeychain("")
		sessions := startWebCore(t, keychain, transport)
		authorization = beginWebSignIn(t, sessions)
		done, err := sessions.FinishSignIn(t.Context(), buildWebCallback(authorization.Get("state"), "code", webCode))
		if err != nil {
			t.Fatal(err)
		}
		if done.GetSignedIn().GetGivenName() != "Fixture" || keychain.ReadToken() != sessionToken ||
			keychain.ReadProvider() == "" {
			t.Fatal("web sign-in did not return the prefill and store the session")
		}
	})
}

func TestAWebSignInGoogleDoesNotCompleteChangesNothing(t *testing.T) {
	t.Parallel()
	refused := corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED
	canceled := corev1.SignInFailure_SIGN_IN_FAILURE_CANCELED
	valid := answerWithWebToken(t)
	withCode := func(state string) *corev1.FinishSignInRequest { return buildWebCallback(state, "code", webCode) }
	withDenial := func(state string) *corev1.FinishSignInRequest {
		return buildWebCallback(state, "error", "access_denied")
	}
	// A valid ID token and valid JSON beyond the response budget rule out a parse failure as the reason.
	large := valid
	const oversizePadding = 128 << 10
	large.Body = append(stub.Body(strings.Repeat(" ", oversizePadding)), valid.Body...)
	for name, tc := range map[string]struct {
		token  *stub.Response
		finish func(state string) *corev1.FinishSignInRequest
		hold   bool
		want   corev1.SignInFailure
	}{
		"wrong state": {finish: func(string) *corev1.FinishSignInRequest { return withCode(sink.Sentinel) }, want: refused},
		"too large":   {token: &large, finish: withCode, want: refused},
		"non-200":     {token: &stub.Response{Status: http.StatusBadRequest, Body: valid.Body}, finish: withCode, want: refused},
		"no ID token": {token: &stub.Response{Status: http.StatusOK, Body: stub.Body(`{"access_token":"ignored"}`)},
			finish: withCode, want: refused},
		"redirect": {token: &stub.Response{Status: http.StatusTemporaryRedirect,
			Header: http.Header{"Location": {"https://other.invalid/"}}}, finish: withCode, want: refused},
		"malformed redirect": {token: &stub.Response{Status: http.StatusTemporaryRedirect,
			Header: http.Header{"Location": {"https://%/?code=" + sink.Sentinel}}}, finish: withCode, want: refused},
		"deadline": {token: &valid, finish: withCode, hold: true,
			want: corev1.SignInFailure_SIGN_IN_FAILURE_UNREACHABLE},
		"Google page canceled": {finish: withDenial, want: canceled},
		"Google page canceled with wrong state": {
			finish: func(string) *corev1.FinishSignInRequest { return withDenial(sink.Sentinel) }, want: refused,
		},
		"canceled": {finish: func(string) *corev1.FinishSignInRequest {
			return &corev1.FinishSignInRequest{Result: &corev1.FinishSignInRequest_Canceled_{
				Canceled: &corev1.FinishSignInRequest_Canceled{},
			}}
		}, want: canceled},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var authorization url.Values
				var exchanges []stub.Exchange
				if tc.token != nil {
					exchange := expectWebCode(&authorization, *tc.token)
					if tc.hold {
						exchange = stub.Hold(exchange)
					}
					exchanges = append(exchanges, exchange)
				}
				keychain := app.NewKeychain("")
				sessions := startWebCore(t, keychain, stub.New(t, exchanges...).Transport)
				authorization = beginWebSignIn(t, sessions)
				done, err := sessions.FinishSignIn(t.Context(), tc.finish(authorization.Get("state")))
				if err != nil {
					t.Fatal(err)
				}
				if got := done.GetFailed().GetReason(); got != tc.want {
					t.Errorf("FinishSignIn reason = %v; want %v", got, tc.want)
				}
				if keychain.ReadToken() != "" || keychain.ReadProvider() != "" {
					t.Error("the keychain holds a session after the failed attempt")
				}
			})
		})
	}
}

func beginWebSignIn(t *testing.T, sessions corev1.SessionService) url.Values {
	begun, err := sessions.BeginSignIn(t.Context(), &corev1.BeginSignInRequest{
		Provider: corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE,
		Via:      corev1.SignInVia_SIGN_IN_VIA_WEB,
		Purpose:  corev1.SignInPurpose_SIGN_IN_PURPOSE_SIGN_IN,
	})
	if err != nil {
		t.Fatal(err)
	}
	web := begun.GetWeb()
	authorization, err := url.Parse(web.GetAuthorizationUrl())
	if err != nil {
		t.Fatal("could not parse Google's authorization URL")
	}
	params := authorization.Query()
	if authorization.Scheme != "https" || authorization.Host != "accounts.google.com" ||
		authorization.Path != "/o/oauth2/v2/auth" || web.GetCallbackScheme() != callbackScheme ||
		params.Get("client_id") != iosClientID || params.Get("redirect_uri") != callbackURI ||
		params.Get("response_type") != "code" || params.Get("scope") != "openid profile" ||
		params.Get("code_challenge_method") != "S256" || params.Get("nonce") == "" ||
		params.Get("state") == "" || params.Get("code_challenge") == "" {
		t.Fatal("the Google authorization request did not describe the expected iOS code flow")
	}
	return params
}

func buildWebCallback(state, field, value string) *corev1.FinishSignInRequest {
	query := url.Values{"state": {state}, field: {value}}
	return &corev1.FinishSignInRequest{Result: &corev1.FinishSignInRequest_Web_{
		Web: &corev1.FinishSignInRequest_Web{CallbackUrl: callbackURI + "?" + query.Encode()},
	}}
}

func answerWithWebToken(t *testing.T) stub.Response {
	return stub.AnswerJSON(t, http.StatusOK, map[string]string{"id_token": webToken})
}

func expectWebCode(authorization *url.Values, answer stub.Response) stub.Exchange {
	return stub.Expect(http.MethodPost, google.TokenURI, func(header http.Header, body []byte) error {
		form, err := url.ParseQuery(string(body))
		verifier := form.Get("code_verifier")
		if err != nil || len(form) != 5 || form.Get("code") != webCode ||
			form.Get("client_id") != iosClientID || form.Get("grant_type") != "authorization_code" ||
			form.Get("redirect_uri") != callbackURI || verifier == "" ||
			digest.DerivePKCEChallenge(verifier) != authorization.Get("code_challenge") ||
			header.Get("Authorization") != "" || header.Get("Content-Type") != "application/x-www-form-urlencoded" {
			return errors.New("the token exchange did not send the code and its PKCE verifier as expected")
		}
		return nil
	}, answer)
}

func startWebCore(t *testing.T, keychain *app.Keychain, transport http.RoundTripper) corev1.SessionService {
	return startCoreWithIdentity(t, keychain, transport, backend.Server, "", &corev1.ProviderClients{
		GoogleIosClientId: iosClientID, GoogleRedirectScheme: callbackScheme,
	}).Services.Session
}
