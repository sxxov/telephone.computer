package session

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"testing/synctest"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

var coreSQLite = templates.New(store.Open)

// No log line holds what a sign-in carries: the platform's ID token, the given name, the session token our server
// issued, the attempt's nonce, or the dev key a dev sign-in signs with, whether our server refuses the sign-in, cannot
// be reached, or signs the device in. Each case ends with a sign-out our server does not take, whose line proves the
// log is the core's.
func TestNoLogLineHoldsWhatASignInCarries(t *testing.T) {
	t.Parallel()
	anyRequest := func(*apiv1.SignInRequest) error { return nil }
	unavailable, err1 := stub.AnswerConnectError(connect.NewError(connect.CodeUnavailable, errors.New("unavailable")))
	refused, err2 := backend.RefuseUnauthenticated()
	signedIn, err3 := backend.AnswerSignIn("s-" + sink.Sentinel)
	signOut, err4 := backend.BuildSignOutExchange(unavailable)
	if err := errors.Join(err1, err2, err3, err4); err != nil {
		t.Fatal(err)
	}
	google, dev := corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE, corev1.SignInProvider_SIGN_IN_PROVIDER_DEV
	for name, tc := range map[string]struct {
		provider corev1.SignInProvider
		signIn   stub.Response
	}{
		"our server refuses the token":     {google, refused},
		"our server is unavailable":        {google, unavailable},
		"our server signs the device in":   {google, signedIn},
		"our server refuses the dev token": {dev, refused},
		"our server signs the dev user in": {dev, signedIn},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				stubbed := stub.New(t, backend.ExpectSignIn(anyRequest, tc.signIn), signOut)
				sessions := makeSessions(t, stubbed.Transport, "k-"+sink.Sentinel, app.Host{Keychain: app.NewKeychain("t-0")},
					log)
				_, err := sessions.BeginSignIn(t.Context(), &corev1.BeginSignInRequest{
					Provider: tc.provider,
					Via:      corev1.SignInVia_SIGN_IN_VIA_NATIVE,
					Purpose:  corev1.SignInPurpose_SIGN_IN_PURPOSE_SIGN_IN,
				})
				if err != nil {
					t.Fatal(err)
				}
				_, err = sessions.FinishSignIn(t.Context(), &corev1.FinishSignInRequest{
					Result: &corev1.FinishSignInRequest_Native_{Native: &corev1.FinishSignInRequest_Native{
						IdToken: "id-" + sink.Sentinel, GivenName: "n-" + sink.Sentinel,
					}},
				})
				if err != nil {
					t.Fatal(err)
				}
				if _, err := sessions.SignOut(t.Context(), &corev1.SignOutRequest{}); err != nil {
					t.Fatal(err)
				}
				sink.Clean(t, log, sink.FormatLine(slog.LevelWarn, "our server did not take the sign-out"))
				sent := &apiv1.SignInRequest{}
				if err := proto.Unmarshal([]byte(stub.ListSent(stubbed)[0].Body), sent); err != nil {
					t.Fatal(err)
				}
				if sent.GetNonce() == "" || strings.Contains(log.String(), sent.GetNonce()) {
					t.Errorf("the attempt's nonce was sent: %t, and logged: %t; want sent, never logged",
						sent.GetNonce() != "", strings.Contains(log.String(), sent.GetNonce()))
				}
			})
		})
	}
}

func TestNoLogLineHoldsWhatAWebSignInCarries(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const (
			code          = "c-" + sink.Sentinel
			token         = "eyJhbGciOiJSUzI1NiJ9.eyJnaXZlbl9uYW1lIjoiRml4dHVyZSJ9." + sink.Sentinel
			tokenEndpoint = "https://oauth2.googleapis.com/token"
		)
		log := sink.New(t)
		signedIn, err1 := backend.AnswerSignIn("s-" + sink.Sentinel)
		unavailable, err2 := stub.AnswerConnectError(connect.NewError(connect.CodeUnavailable, errors.New(sink.Sentinel)))
		signOut, err3 := backend.BuildSignOutExchange(unavailable)
		if err := errors.Join(err1, err2, err3); err != nil {
			t.Fatal(err)
		}
		exchange := stub.Expect(http.MethodPost, tokenEndpoint, func(header http.Header, _ []byte) error {
			if header.Get("Authorization") != "" {
				return errors.New("the provider exchange carried an Authorization header")
			}
			return nil
		}, stub.AnswerJSON(t, http.StatusOK, map[string]string{"id_token": token}))
		stubbed := stub.New(t, exchange, backend.ExpectSignIn(func(*apiv1.SignInRequest) error { return nil }, signedIn), signOut)
		sessions := makeSessions(t, stubbed.Transport, "", app.Host{Keychain: app.NewKeychain("t-0")}, log)
		sessions.loadIdentity = func() *corev1.ProviderClients {
			return &corev1.ProviderClients{GoogleIosClientId: "fixture.apps.googleusercontent.com",
				GoogleRedirectScheme: "com.googleusercontent.apps.fixture"}
		}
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

// makeSessions returns the session service over the memory windows of a fresh core.sqlite, which reach our server
// through transport, signing as dev with devKey ("" for none), and the app through host, logging to log.
func makeSessions(t *testing.T, transport http.RoundTripper, devKey string, host app.Host, log io.Writer) *Service {
	served := host.Serve()
	device := &corev1.DeviceDescription{Platform: corev1.DevicePlatform_DEVICE_PLATFORM_ANDROID, Model: "Pixel 9"}
	windows := coresync.New(coreSQLite.Open(t), coresync.NewClient(transport, backend.Server, device, served), served)
	return New(func() (*coresync.Sync, error) { return windows, nil }, func() string { return devKey },
		func() *corev1.ProviderClients { return nil }, transport, logging.New(log))
}
