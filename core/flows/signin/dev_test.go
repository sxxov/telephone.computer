package signin_test

import (
	"errors"
	"fmt"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/identity/dev"
)

// devKey is the local dev server's sign-in key, as a dev:* task hands a build server/.dev/dev-sign-in-key's.
const devKey = "k-" + sink.Sentinel

// A local dev build signs in as the dev user with no provider: the core signs the dev token itself with the key Start
// held, for the nonce whose digest it answered BeginSignIn with, and the app's native answer carries no token. Our
// server is sent a token that its stand-in (backend.CheckDevToken) checks with that key as the dev user's, with that
// nonce, and the session starts as a native one does.
func TestADevBuildSignsInAsTheDevUser(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var digested string
		signedIn, err := backend.AnswerSignIn(sessionToken)
		if err != nil {
			t.Fatal(err)
		}
		keychain := app.NewKeychain("")
		c := startCore(t, keychain, stub.New(t, backend.ExpectSignIn(checkDevSignIn(&digested), signedIn)).Transport,
			backend.Server, devKey)
		stream := followSession(t, c.Services.Session)
		digested = beginDevSignIn(t, c.Services.Session)
		done, err := c.Services.Session.FinishSignIn(t.Context(), answerNatively("", ""))
		if err != nil {
			t.Fatal(err)
		}
		if done.GetSignedIn() == nil {
			t.Errorf("FinishSignIn = %v; want signed in", done)
		}
		synctest.Wait()
		if keychain.ReadToken() != sessionToken || keychain.ReadProvider() == "" {
			t.Errorf("signed in, the keychain holds the session token: %t, a provider: %t; want both",
				keychain.ReadToken() == sessionToken, keychain.ReadProvider() != "")
		}
		want := []string{signedOut, "signed in with " + corev1.SignInProvider_SIGN_IN_PROVIDER_DEV.String()}
		if got := stream.readStates(t); !slices.Equal(got, want) {
			t.Errorf("the session's stream sent %q; want %q", got, want)
		}
	})
}

// A build no dev:* task made holds no dev key, so its dev sign-in is REFUSED, sends our server nothing, and leaves the
// keychain empty: no build but a local dev one signs in as anyone through the dev provider.
func TestABuildWithNoDevKeyRefusesTheDevSignIn(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		keychain := app.NewKeychain("")
		c := startCore(t, keychain, stub.New(t).Transport, backend.Server, "")
		beginDevSignIn(t, c.Services.Session)
		done, err := c.Services.Session.FinishSignIn(t.Context(), answerNatively(idToken, ""))
		if err != nil {
			t.Fatal(err)
		}
		if got := done.GetFailed().GetReason(); got != corev1.SignInFailure_SIGN_IN_FAILURE_REFUSED {
			t.Errorf("FinishSignIn = %v; want REFUSED", done)
		}
		synctest.Wait()
		if keychain.ReadToken() != "" || keychain.ReadProvider() != "" {
			t.Errorf("refused, the keychain holds a token: %t, a provider: %t; want neither",
				keychain.ReadToken() != "", keychain.ReadProvider() != "")
		}
	})
}

// checkDevSignIn passes a SignIn through the dev provider that names the device as Start described it, whose token
// backend.CheckDevToken passes with devKey, now, as the dev user's, for the nonce sent, whose digest is the one
// BeginSignIn answered, as *digested holds it once the test began the attempt.
func checkDevSignIn(digested *string) func(*apiv1.SignInRequest) error {
	return func(req *apiv1.SignInRequest) error {
		subject, err := backend.CheckDevToken([]byte(devKey), req.GetIdToken(), req.GetNonce(), time.Now())
		switch {
		case req.GetProvider() != apiv1.Provider_PROVIDER_DEV:
			return fmt.Errorf("the sign-in names %v", req.GetProvider())
		case err != nil:
			return err
		case subject != dev.Subject:
			return errors.New("the dev token names another account than the dev user")
		case !proto.Equal(req.GetDevice(), described):
			return fmt.Errorf("the sign-in describes the device as %v", req.GetDevice())
		case digest.Sum(digest.SignInNonce, req.GetNonce()) != *digested:
			return errors.New("the sign-in's nonce is not the one whose digest BeginSignIn answered")
		}
		return nil
	}
}

// beginDevSignIn begins a sign-in through the dev provider, and returns the digest BeginSignIn answered.
func beginDevSignIn(t *testing.T, sessions corev1.SessionService) string {
	begun, err := sessions.BeginSignIn(t.Context(), &corev1.BeginSignInRequest{
		Provider: corev1.SignInProvider_SIGN_IN_PROVIDER_DEV,
		Via:      corev1.SignInVia_SIGN_IN_VIA_NATIVE,
		Purpose:  corev1.SignInPurpose_SIGN_IN_PURPOSE_SIGN_IN,
	})
	if err != nil {
		t.Fatal(err)
	}
	return begun.GetNative().GetNonceDigest()
}
