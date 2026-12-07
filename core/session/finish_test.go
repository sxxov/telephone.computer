package session

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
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
// issued, or the attempt's nonce, whether our server refuses the sign-in, cannot be reached, or signs the device in.
// Each case ends with a sign-out our server does not take, whose line proves the log is the core's.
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
	for name, signIn := range map[string]stub.Response{
		"our server refuses the token":   refused,
		"our server is unavailable":      unavailable,
		"our server signs the device in": signedIn,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				stubbed := stub.New(t, backend.ExpectSignIn(anyRequest, signIn), signOut)
				sessions := makeSessions(t, stubbed.Transport, app.Host{Keychain: app.NewKeychain("t-0")}, log)
				_, err := sessions.BeginSignIn(t.Context(), &corev1.BeginSignInRequest{
					Provider: corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE,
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

// makeSessions returns the session service over the memory windows of a fresh core.sqlite, which reach our server
// through transport and the app through host, logging to log.
func makeSessions(t *testing.T, transport http.RoundTripper, host app.Host, log io.Writer) *Service {
	served := host.Serve()
	device := &corev1.DeviceDescription{Platform: corev1.DevicePlatform_DEVICE_PLATFORM_ANDROID, Model: "Pixel 9"}
	windows := coresync.New(coreSQLite.Open(t), coresync.NewClient(transport, backend.Server, device, served), served)
	return New(func() (*coresync.Sync, error) { return windows, nil }, logging.New(log))
}
