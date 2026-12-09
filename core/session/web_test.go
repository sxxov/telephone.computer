package session

import (
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"testing/synctest"

	"connectrpc.com/connect"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/google"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
)

func TestNoLogLineHoldsWhatAWebSignInCarries(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const (
			code  = "c-" + sink.Sentinel
			token = "eyJhbGciOiJSUzI1NiJ9.eyJnaXZlbl9uYW1lIjoiRml4dHVyZSJ9." + sink.Sentinel
		)
		log := sink.New(t)
		signedIn, err1 := backend.AnswerSignIn("s-" + sink.Sentinel)
		unavailable, err2 := stub.AnswerConnectError(connect.NewError(connect.CodeUnavailable, errors.New(sink.Sentinel)))
		signOut, err3 := backend.BuildSignOutExchange(unavailable)
		if err := errors.Join(err1, err2, err3); err != nil {
			t.Fatal(err)
		}
		exchange := stub.Expect(http.MethodPost, google.TokenURI, func(header http.Header, _ []byte) error {
			if header.Get("Authorization") != "" {
				return errors.New("the provider exchange carried an Authorization header")
			}
			return nil
		}, stub.AnswerJSON(t, http.StatusOK, map[string]string{"id_token": token}))
		stubbed := stub.New(t, exchange, backend.ExpectSignIn(func(*apiv1.SignInRequest) error { return nil }, signedIn), signOut)
		identity := &corev1.ProviderClients{
			GoogleIosClientId:    "fixture.apps.googleusercontent.com",
			GoogleRedirectScheme: "com.googleusercontent.apps.fixture",
		}
		sessions := makeSessions(t, stubbed.Transport, "", identity, app.Host{Keychain: app.NewKeychain("t-0")}, log)
		begun, err := sessions.BeginSignIn(t.Context(), &corev1.BeginSignInRequest{
			Provider: corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE,
			Via:      corev1.SignInVia_SIGN_IN_VIA_WEB,
			Purpose:  corev1.SignInPurpose_SIGN_IN_PURPOSE_SIGN_IN,
		})
		if err != nil {
			t.Fatal(err)
		}
		authorization, err := url.Parse(begun.GetWeb().GetAuthorizationUrl())
		if err != nil {
			t.Fatal("the authorization URL did not parse")
		}
		state := authorization.Query().Get("state")
		query := url.Values{"state": {state}, "code": {code}}
		callback := authorization.Query().Get("redirect_uri") + "?" + query.Encode()
		done, err := sessions.FinishSignIn(t.Context(), &corev1.FinishSignInRequest{
			Result: &corev1.FinishSignInRequest_Web_{Web: &corev1.FinishSignInRequest_Web{CallbackUrl: callback}},
		})
		if err != nil || done.GetSignedIn() == nil {
			t.Fatal("the web flow did not sign in")
		}
		if _, err := sessions.SignOut(t.Context(), &corev1.SignOutRequest{}); err != nil {
			t.Fatal(err)
		}
		sink.Clean(t, log, sink.FormatLine(slog.LevelWarn, "our server did not take the sign-out"))
		form, err := url.ParseQuery(stub.ListSent(stubbed)[0].Body)
		if err != nil || form.Get("code_verifier") == "" || state == "" {
			t.Fatal("the sign-in did not produce a verifier and state")
		}
		for name, value := range map[string]string{"verifier": form.Get("code_verifier"), "state": state, "callback": callback} {
			if strings.Contains(log.String(), value) {
				t.Errorf("the log contains the web sign-in's %s", name)
			}
		}
	})
}
