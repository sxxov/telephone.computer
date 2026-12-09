package signin_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sync"
	"testing"
	"testing/synctest"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
)

// device is the phone as its platform describes it to Start, and described as our server must be told it at sign-in.
var (
	device    = &corev1.DeviceDescription{Platform: corev1.DevicePlatform_DEVICE_PLATFORM_IOS, Model: "iPhone18,1"}
	described = &apiv1.DeviceDescription{Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1"}
)

// idToken is the provider's answer the platform hands the app, sessionToken the session our server issues for it, and
// givenName the name the platform's credential carries.
const (
	idToken      = "id-" + sink.Sentinel
	sessionToken = "s-" + sink.Sentinel
	givenName    = "n-" + sink.Sentinel
)

// signedOut, noServer and signedInByGoogle are the states the session's stream sends, as describeState words them.
const (
	signedOut = "signed out"
	noServer  = "no server"
)

var signedInByGoogle = "signed in with " + corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE.String()

// A sign-in with the ID token the platform returned starts the session: the core gives the app only the digest of the
// nonce it holds, sends our server that nonce with the token and Start's device, keeps the session token beside its
// provider in the keychain, and the session's stream goes from signed out to signed in with that provider. The app
// gets back the given name its credential carried.
func TestASignInWithTheProvidersTokenStartsTheSession(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var digested string
		signedIn, err := backend.AnswerSignIn(sessionToken)
		if err != nil {
			t.Fatal(err)
		}
		keychain := app.NewKeychain("")
		c := startCore(t, keychain, stub.New(t, backend.ExpectSignIn(checkSignIn(&digested), signedIn)).Transport,
			backend.Server, "")
		stream := followSession(t, c.Services.Session)
		digested = beginNativeSignIn(t, c.Services.Session)
		done, err := c.Services.Session.FinishSignIn(t.Context(), answerNatively(idToken, givenName))
		if err != nil {
			t.Fatal(err)
		}
		if got := done.GetSignedIn().GetGivenName(); got != givenName {
			t.Errorf("FinishSignIn = %v; want signed in, naming the credential's given name", done)
		}
		synctest.Wait()
		if keychain.ReadToken() != sessionToken || keychain.ReadProvider() == "" {
			t.Errorf("signed in, the keychain holds the session token: %t, a provider: %t; want both",
				keychain.ReadToken() == sessionToken, keychain.ReadProvider() != "")
		}
		if got, want := stream.readStates(t), []string{signedOut, signedInByGoogle}; !slices.Equal(got, want) {
			t.Errorf("the session's stream sent %q; want %q", got, want)
		}
	})
}

// An attempt that does not sign in leaves the keychain and the session's stream as they were, and answers why: our
// server refusing the token, as it refuses a token minted for an attempt a second BeginSignIn replaced, is REFUSED;
// a server that does not answer, or is unavailable, is UNREACHABLE; the person backing out is CANCELED, and sends
// nothing.
func TestAnAttemptThatDoesNotSignInChangesNothing(t *testing.T) {
	t.Parallel()
	anyRequest := func(*apiv1.SignInRequest) error { return nil }
	for name, tc := range map[string]struct {
		// exchange is how our server takes the attempt's SignIn, given the digests the provider was handed by the first
		// BeginSignIn and the second; nil when none is sent.
		exchange func(first, second *string) (stub.Exchange, error)
		again    bool // a second BeginSignIn before the platform answers the first
		canceled bool
		want     corev1.SignInFailure
	}{
		"our server refuses the token": {exchange: func(_, _ *string) (stub.Exchange, error) {
			refused, err := backend.RefuseUnauthenticated()
			return backend.ExpectSignIn(anyRequest, refused), err
		}, want: corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED},
		"a second BeginSignIn replaced the attempt": {again: true, exchange: func(first, second *string) (stub.Exchange,
			error,
		) {
			// The token embeds the first attempt's digest, which our server compares with the digest of the nonce sent.
			refused, err := backend.RefuseUnauthenticated()
			return backend.ExpectSignIn(func(req *apiv1.SignInRequest) error {
				switch digest.Sum(digest.SignInNonce, req.GetNonce()) {
				case *first:
					return errors.New("the core sent the replaced attempt's nonce")
				case *second:
					return nil
				}
				return errors.New("the core sent a nonce of no attempt")
			}, refused), err
		}, want: corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED},
		"our server does not answer": {exchange: func(_, _ *string) (stub.Exchange, error) {
			return stub.Hold(backend.ExpectSignIn(anyRequest, stub.Response{})), nil
		}, want: corev1.SignInFailure_SIGN_IN_FAILURE_UNREACHABLE},
		"our server is unavailable": {exchange: func(_, _ *string) (stub.Exchange, error) {
			unavailable, err := stub.AnswerConnectError(connect.NewError(connect.CodeUnavailable,
				errors.New("unavailable")))
			return backend.ExpectSignIn(anyRequest, unavailable), err
		}, want: corev1.SignInFailure_SIGN_IN_FAILURE_UNREACHABLE},
		"the person backs out": {canceled: true, want: corev1.SignInFailure_SIGN_IN_FAILURE_CANCELED},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var first, second string
				var exchanges []stub.Exchange
				if tc.exchange != nil {
					exchange, err := tc.exchange(&first, &second)
					if err != nil {
						t.Fatal(err)
					}
					exchanges = append(exchanges, exchange)
				}
				keychain := app.NewKeychain("")
				c := startCore(t, keychain, stub.New(t, exchanges...).Transport, backend.Server, "")
				stream := followSession(t, c.Services.Session)
				first = beginNativeSignIn(t, c.Services.Session)
				if tc.again {
					second = beginNativeSignIn(t, c.Services.Session)
				}
				answer := answerNatively(idToken, givenName)
				if tc.canceled {
					answer = &corev1.FinishSignInRequest{Result: &corev1.FinishSignInRequest_Canceled_{
						Canceled: &corev1.FinishSignInRequest_Canceled{},
					}}
				}
				done, err := c.Services.Session.FinishSignIn(t.Context(), answer)
				if err != nil {
					t.Fatal(err)
				}
				if got := done.GetFailed().GetReason(); got != tc.want {
					t.Errorf("FinishSignIn = %v; want it failed as %v", done, tc.want)
				}
				synctest.Wait()
				if keychain.ReadToken() != "" || keychain.ReadProvider() != "" {
					t.Errorf("after the attempt the keychain holds a token: %t, a provider: %t; want neither",
						keychain.ReadToken() != "", keychain.ReadProvider() != "")
				}
				if got, want := stream.readStates(t), []string{signedOut}; !slices.Equal(got, want) {
					t.Errorf("the session's stream sent %q; want %q", got, want)
				}
			})
		})
	}
}

// SignOut asks our server to sign the session's device out, once and with its token, and ends the session on the
// phone whatever the answer: a person who taps Sign out is never kept signed in.
func TestSignOutEndsTheSessionWhateverOurServerAnswers(t *testing.T) {
	t.Parallel()
	for name, answer := range map[string]func() (stub.Exchange, error){
		"our server signs the device out": backend.AnswerSignOut,
		"our server is unavailable": func() (stub.Exchange, error) {
			unavailable, err := stub.AnswerConnectError(connect.NewError(connect.CodeUnavailable,
				errors.New("unavailable")))
			if err != nil {
				return stub.Exchange{}, err
			}
			return backend.BuildSignOutExchange(unavailable)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var digested string
				signedIn, err1 := backend.AnswerSignIn(sessionToken)
				signOut, err2 := answer()
				if err := errors.Join(err1, err2); err != nil {
					t.Fatal(err)
				}
				stubbed := stub.New(t, backend.ExpectSignIn(checkSignIn(&digested), signedIn), signOut)
				keychain := app.NewKeychain("")
				c := startCore(t, keychain, stubbed.Transport, backend.Server, "")
				stream := followSession(t, c.Services.Session)
				digested = beginNativeSignIn(t, c.Services.Session)
				if _, err := c.Services.Session.FinishSignIn(t.Context(), answerNatively(idToken, "")); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				if _, err := c.Services.Session.SignOut(t.Context(), &corev1.SignOutRequest{}); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				if keychain.ReadToken() != "" || keychain.ReadProvider() != "" {
					t.Errorf("signed out, the keychain holds a token: %t, a provider: %t; want neither",
						keychain.ReadToken() != "", keychain.ReadProvider() != "")
				}
				sent := stub.ListSent(stubbed)
				if len(sent) != 2 || sent[1].Authorization != "Bearer "+sessionToken {
					t.Errorf("our server was sent %d calls; want the sign-in, then one sign-out with the session", len(sent))
				}
				want := []string{signedOut, signedInByGoogle, signedOut}
				if got := stream.readStates(t); !slices.Equal(got, want) {
					t.Errorf("the session's stream sent %q; want %q", got, want)
				}
			})
		})
	}
}

// A core whose Start named no server has no session to show: the stream says so, and the app's root goes on.
func TestACoreWithNoServerReportsNoServer(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		c := startCore(t, app.NewKeychain(""), stub.New(t).Transport, "", "")
		stream := followSession(t, c.Services.Session)
		if got, want := stream.readStates(t), []string{noServer}; !slices.Equal(got, want) {
			t.Errorf("the session's stream sent %q; want %q", got, want)
		}
	})
}

// startCore starts a fresh install's core over keychain, reaching server ("" for none) through transport, holding
// devKey as a dev:* task's build does ("" for none), and closes it when the test ends.
func startCore(t *testing.T, keychain *app.Keychain, transport http.RoundTripper, server, devKey string) *core.Core {
	return startCoreWithIdentity(t, keychain, transport, server, devKey, nil)
}

func startCoreWithIdentity(t *testing.T, keychain *app.Keychain, transport http.RoundTripper, server, devKey string,
	identity *corev1.ProviderClients,
) *core.Core {
	c := core.New(app.Host{Keychain: keychain}.Serve(), transport, nil)
	_, err := c.Services.Lifecycle.Start(t.Context(),
		&corev1.StartRequest{DataDirectory: t.TempDir(), ServerUrl: server, Device: device, DevSignInKey: devKey,
			Identity: identity})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
	return c
}

// checkSignIn passes a SignIn of the platform's token from Google that names the device as Start described it and
// carries the nonce whose digest the provider was handed, as *digested holds it once the test began the attempt.
func checkSignIn(digested *string) func(*apiv1.SignInRequest) error {
	return func(req *apiv1.SignInRequest) error {
		switch {
		case req.GetProvider() != apiv1.Provider_PROVIDER_GOOGLE:
			return fmt.Errorf("the sign-in names %v", req.GetProvider())
		case req.GetIdToken() != idToken:
			return errors.New("the sign-in carries another ID token than the platform's")
		case !proto.Equal(req.GetDevice(), described):
			return fmt.Errorf("the sign-in describes the device as %v", req.GetDevice())
		case digest.Sum(digest.SignInNonce, req.GetNonce()) != *digested:
			return errors.New("the sign-in's nonce is not the one whose digest the provider was handed")
		}
		return nil
	}
}

// beginNativeSignIn begins a native sign-in with Google, and returns the digest the provider is to embed.
func beginNativeSignIn(t *testing.T, sessions corev1.SessionService) string {
	begun, err := sessions.BeginSignIn(t.Context(), &corev1.BeginSignInRequest{
		Provider: corev1.SignInProvider_SIGN_IN_PROVIDER_GOOGLE,
		Via:      corev1.SignInVia_SIGN_IN_VIA_NATIVE,
		Purpose:  corev1.SignInPurpose_SIGN_IN_PURPOSE_SIGN_IN,
	})
	if err != nil {
		t.Fatal(err)
	}
	if begun.GetNative().GetNonceDigest() == "" {
		t.Fatalf("BeginSignIn = %v; want a nonce digest for the platform", begun)
	}
	return begun.GetNative().GetNonceDigest()
}

// answerNatively is the platform's credential, as the app hands it over.
func answerNatively(token, name string) *corev1.FinishSignInRequest {
	return &corev1.FinishSignInRequest{Result: &corev1.FinishSignInRequest_Native_{
		Native: &corev1.FinishSignInRequest_Native{IdToken: token, GivenName: name},
	}}
}

// sessionStream is what ObserveSession sent the app's root, in order.
type sessionStream struct {
	mu      sync.Mutex
	updates []*corev1.ObserveSessionResponse
}

// followSession subscribes to the session as the app's root does, until the test ends, and waits for its first send.
func followSession(t *testing.T, sessions corev1.SessionService) *sessionStream {
	ctx, cancel := context.WithCancel(context.Background())
	s := &sessionStream{}
	ended := make(chan error, 1)
	go func() {
		ended <- sessions.ObserveSession(ctx, &corev1.ObserveSessionRequest{},
			func(update *corev1.ObserveSessionResponse) error {
				s.mu.Lock()
				defer s.mu.Unlock()
				s.updates = append(s.updates, update)
				return nil
			})
	}()
	t.Cleanup(func() {
		cancel()
		if err := <-ended; !errors.Is(err, context.Canceled) {
			t.Errorf("ObserveSession ended with %v; want it to run until the app left", err)
		}
	})
	synctest.Wait()
	return s
}

// readStates returns each state the stream sent, as its words say it, and fails t unless the first came in a
// snapshot of the one row and each later as an update of it.
func (s *sessionStream) readStates(t *testing.T) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var states []string
	for i, update := range s.updates {
		rows := update.GetRows()
		changes := update.GetChanges()
		snapshot := i == 0
		if update.GetSnapshot() != snapshot || len(rows) != 1 ||
			!snapshot && (len(changes) != 1 || changes[0].GetUpdate() == nil || changes[0].GetUpdate().GetRow() != 0) {
			t.Errorf("the stream's send %d is %v; want a snapshot of one row first, then updates of it", i, update)
			continue
		}
		states = append(states, describeState(rows[0].GetState()))
	}
	return states
}

func describeState(state *corev1.SessionState) string {
	switch {
	case state.GetNoServer() != nil:
		return noServer
	case state.GetSignedOut() != nil:
		return signedOut
	case state.GetSignedIn() != nil:
		return "signed in with " + state.GetSignedIn().GetProvider().String()
	}
	return fmt.Sprint(state)
}
