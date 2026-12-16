package push

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"connectrpc.com/connect"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	coresync "telephone.computer/core/sync"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/random"
	"telephone.computer/shared/sensitive"
)

// coreSQLite is a fresh core.sqlite for each test.
var coreSQLite = templates.New(store.Open)

// token is the app's token at FCM, and endpoint what our server gives a linked account: an identifier and a secret,
// which the sentinel stands for, so a log that held either would fail the sink's check.
const (
	token    = "fcm-" + sink.Sentinel
	endpoint = backend.Server + "/push/" + sink.Sentinel
)

// notSet is the line the service logs for an account whose endpoint was not set.
var notSet = sink.FormatLine(slog.LevelWarn, "an account's push endpoint was not set")

var setToken = &corev1.SetPushTokenRequest{Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: token}

// newService returns the service over a core.sqlite of its own holding accounts accounts, and our server's client
// over transport, signed in, logging to log.
func newService(t *testing.T, transport http.RoundTripper, log *sink.Writer, accounts int) (*Service, *store.Store) {
	st := coreSQLite.Open(t)
	err := st.Write(t.Context(), func(q *coredb.Queries) error {
		for i := range accounts {
			if _, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: "testnet",
				LoginID: "login-" + string(rune('a'+i))}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	host := app.Host{Token: "t"}.Serve()
	windows := coresync.New(st, coresync.NewClient(transport, backend.Server, nil, host), host,
		slog.New(slog.DiscardHandler))
	return New(func() (*store.Store, error) { return st, nil }, func() (*coresync.Sync, error) { return windows, nil },
		logging.New(log)), st
}

// serve returns a strict stub of our server taking exchanges, failing t on an error building them.
func serve(t *testing.T, errs []error, exchanges ...stub.Exchange) *http.Client {
	if err := errors.Join(errs...); err != nil {
		t.Fatal(err)
	}
	return stub.New(t, exchanges...)
}

// listReferences returns the references stubbed was sent.
func listReferences(t *testing.T, stubbed *http.Client) []string {
	references, err := backend.ListPushReferences(stubbed)
	if err != nil {
		t.Fatal(err)
	}
	return references
}

// An account our server refuses an endpoint, as it refuses one past the device's cap, is logged by its error's class
// alone and registers again at the next registration of the same token, under the reference it kept, while an account
// that got its endpoint is not asked again. Nothing the core logs holds the token, an endpoint or a reference.
func TestARefusedAccountRegistersAgainAndTheLogHoldsNoTokenEndpointOrReference(t *testing.T) {
	t.Parallel()
	out := sink.New(t)
	full, err1 := stub.AnswerConnectError(connect.NewError(connect.CodeResourceExhausted, errors.New("full")))
	given, err2 := backend.AnswerPushEndpoint(endpoint)
	proof, err3 := backend.ExpectPushProof(token, "", true)
	first := serve(t, []error{err1, err2, err3}, proof, backend.ExpectPushEndpoint(token, full),
		backend.ExpectPushEndpoint(token, given))
	server := &stub.Restartable{}
	server.Restart(first)
	s, st := newService(t, server, out, 2)
	if _, err := s.SetPushToken(t.Context(), setToken); err != nil {
		t.Fatal(err)
	}
	sink.Clean(t, out, notSet)
	proof, err := backend.ExpectPushProof(token, "", true)
	second := serve(t, []error{err}, proof, backend.ExpectPushEndpoint(token, given))
	server.Restart(second)
	if _, err := s.SetPushToken(t.Context(), setToken); err != nil {
		t.Fatal(err)
	}
	asked, again := listReferences(t, first), listReferences(t, second)
	if len(asked) != 2 || len(again) != 1 || again[0] != asked[0] || asked[0] == asked[1] {
		t.Fatalf("the accounts' calls named %d then %d references, the refused one's again: %t; want two different, "+
			"then the refused one's", len(asked), len(again), len(again) == 1 && again[0] == asked[0])
	}
	accounts, err1 := st.ListPushAccounts(t.Context())
	minted, err2 := random.MakeToken()
	if err := errors.Join(err1, err2); err != nil {
		t.Fatal(err)
	}
	for _, a := range accounts {
		if a.TokenDigest == "" || len(a.Reference) != len(minted) {
			t.Errorf("an account holds a reference of %d characters and a digest: %t; want a random token's %d and one",
				len(a.Reference), a.TokenDigest != "", len(minted))
		}
	}
	for _, reference := range asked {
		if strings.Contains(out.String(), reference) {
			t.Error("the log holds an account's reference")
		}
	}
}

// Our server answering the proof unproven has sent the token a challenge doorbell, so no account is asked an endpoint
// until the challenge's echo proves it; with no token set, the echo has nothing to prove and calls nothing.
func TestNoAccountRegistersUntilTheTokenIsProven(t *testing.T) {
	t.Parallel()
	server := &stub.Restartable{}
	server.Restart(stub.New(t))
	s, _ := newService(t, server, sink.New(t), 1)
	if err := s.ProveToken(t.Context(), sensitive.NewSecret("challenge")); err != nil {
		t.Fatalf("ProveToken with no token = %v; want nothing done", err)
	}
	unproven, err := backend.ExpectPushProof(token, "", false)
	server.Restart(serve(t, []error{err}, unproven))
	if _, err := s.SetPushToken(t.Context(), setToken); err != nil {
		t.Fatal(err)
	}
	given, err1 := backend.AnswerPushEndpoint(endpoint)
	echo, err2 := backend.ExpectPushProof(token, "challenge", true)
	proven := serve(t, []error{err1, err2}, echo, backend.ExpectPushEndpoint(token, given))
	server.Restart(proven)
	if err := s.ProveToken(t.Context(), sensitive.NewSecret("challenge")); err != nil {
		t.Fatal(err)
	}
	if references := listReferences(t, proven); len(references) != 1 {
		t.Errorf("the proven token gave %d accounts an endpoint; want 1", len(references))
	}
}

// A registration waits for the one running, until its context ends.
func TestARegistrationWaitsForTheOneRunning(t *testing.T) {
	t.Parallel()
	s, _ := newService(t, stub.New(t).Transport, sink.New(t), 0)
	s.turn <- struct{}{}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := s.SetPushToken(ctx, setToken); !errors.Is(err, context.Canceled) {
		t.Errorf("SetPushToken while another runs, canceled = %v; want context.Canceled", err)
	}
}

// A session that ends between our server's answer to an account's call and the core's record of it leaves the account
// with no token digest: our server deleted the endpoint with the session, so the next session's registration must ask
// the account again rather than skip it as holding one for this token.
func TestASessionEndedBetweenTheAnswerAndTheRecordLeavesTheAccountToRegisterAgain(t *testing.T) {
	t.Parallel()
	given, err1 := backend.AnswerPushEndpoint(endpoint)
	proof, err2 := backend.ExpectPushProof(token, "", true)
	server := &signingOut{server: serve(t, []error{err1, err2}, proof, backend.ExpectPushEndpoint(token, given)).Transport,
		after: 2}
	s, st := newService(t, server, sink.New(t), 1)
	windows, err := s.loadSync()
	if err != nil {
		t.Fatal(err)
	}
	server.windows = windows
	if _, err := s.SetPushToken(t.Context(), setToken); err != nil {
		t.Fatal(err)
	}
	accounts, err := st.ListPushAccounts(t.Context())
	if err != nil || len(accounts) != 1 || accounts[0].TokenDigest != "" || accounts[0].Reference == "" {
		t.Errorf("after the session ended mid-registration the account holds a reference: %t and a digest: %t, %v; "+
			"want the reference and no digest", len(accounts) == 1 && accounts[0].Reference != "",
			len(accounts) == 1 && accounts[0].TokenDigest != "", err)
	}
}

// signingOut is our server's transport, which signs the device out (CloseSession) once it has answered its after-th
// call, so the sign-out lands between that answer and what the core does with it.
type signingOut struct {
	server  http.RoundTripper
	after   int32
	calls   atomic.Int32
	windows *coresync.Sync
}

func (s *signingOut) RoundTrip(req *http.Request) (*http.Response, error) {
	res, err := s.server.RoundTrip(req)
	if err != nil || s.calls.Add(1) != s.after {
		return res, err
	}
	return res, s.windows.CloseSession(req.Context())
}
