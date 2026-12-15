package state_test

import (
	"context"
	"database/sql"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api"
	"telephone.computer/server/billing"
	"telephone.computer/server/config"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/push"
	"telephone.computer/server/services"
	"telephone.computer/server/state"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// The tests' Spaces.
const (
	space  = "00000000-0000-4000-8000-00000000000a"
	work   = "00000000-0000-4000-8000-00000000000c"
	club   = "00000000-0000-4000-8000-00000000000d"
	unpaid = "00000000-0000-4000-8000-00000000000e"
)

// The tests' chats, one assigned to each Space.
var chatA, chatB, chatC, chatU = canon.FormatChatKey("testnet", "linked", "a"), canon.FormatChatKey("testnet", "linked", "b"),
	canon.FormatChatKey("testnet", "linked", "c"), canon.FormatChatKey("testnet", "linked", "u")

// serving is the configuration the tests' server serves under: no payment bypass, so a test pays for each Space.
var serving = config.Config{PublicURL: "https://server.test"}

// mountMux returns every service over f, behind the gate, as the server mounts them, logging nowhere. It offers no
// identity provider: these tests' users sign in through handler.SignIn.
func mountMux(f *database.File) *api.Mux {
	logger := logging.New(io.Discard)
	tokens := oidc.New(config.Identity{}, time.Time{}, nil, logger)
	bills := billing.New(config.StoreBilling{}, f, nil, nil, nil, logger)
	// No test here uploads a window or asks for options, so ChatService and SuggestionService have no service behind
	// them.
	return services.BuildMux(f, tokens, bills, nil, nil, (&bucket.Landing{}).Wait, serving, push.Gateways{}, logger)
}

// startServer serves mountMux(f) on loopback, as the server serves it; the caller closes it.
func startServer(f *database.File) *httptest.Server {
	return endpoint.Serve(mountMux(f), logging.New(io.Discard))
}

// actAs returns ctx for a call made with session, and the call's headers.
func actAs(ctx context.Context, session string) (context.Context, connect.CallInfo) {
	ctx, call := connect.NewClientContext(ctx)
	call.RequestHeader().Set("Authorization", "Bearer "+session)
	return ctx, call
}

// fetchState returns a device's GetState with session, sending etag as If-None-Match unless empty: the state, or nil
// when unchanged, and the answer's headers.
func fetchState(ctx context.Context, client apiv1connect.StateServiceClient, session, etag string) (
	*apiv1.GetStateResponse, http.Header, error,
) {
	ctx, call := actAs(ctx, session)
	if etag != "" {
		call.RequestHeader().Set("If-None-Match", etag)
	}
	res, err := client.GetState(ctx, &apiv1.GetStateRequest{})
	if connect.IsNotModifiedError(err) {
		return nil, call.ResponseHeader(), nil
	}
	return res, call.ResponseHeader(), err
}

// isTagged reports whether header names res's ETag, the digest of the answer.
func isTagged(res *apiv1.GetStateResponse, header http.Header) bool {
	tag, err := state.DeriveETag(res)
	return err == nil && header.Get("Etag") == tag
}

// parseMaxAge returns how long the answer with header holds, by its Cache-Control, which also keeps it out of shared
// caches; -1 when it says otherwise.
func parseMaxAge(header http.Header) time.Duration {
	seconds, ok := strings.CutPrefix(header.Get("Cache-Control"), "private, max-age=")
	n, err := strconv.Atoi(seconds)
	if !ok || err != nil {
		return -1
	}
	return time.Duration(n) * time.Second
}

// createSpace has the caller with session make the Space id, assigning chat, with their Select All on if selectAll.
func createSpace(ctx context.Context, client apiv1connect.SpaceServiceClient, session, id, chat string,
	selectAll bool,
) error {
	ctx, _ = actAs(ctx, session)
	_, err := client.Create(ctx, &apiv1.SpaceServiceCreateRequest{
		SpaceId: id, Name: "Space " + id[len(id)-2:], Plan: apiv1.Plan_PLAN_TEAM,
		Chats: &apiv1.Chats{Keys: []string{chat}}, SelectAll: selectAll,
	})
	return err
}

// makeLapsing has the caller with session make four Spaces, through client, whose paid periods end one by one from
// start: space, paid for an hour, assigning chatA; work, for two, assigning chatB with their Select All on; club, for
// three, assigning chatC; and unpaid, never paid for, assigning chatU.
func makeLapsing(ctx context.Context, f *database.File, client apiv1connect.SpaceServiceClient, session string,
	start time.Time,
) error {
	for _, s := range []struct {
		id, chat  string
		selectAll bool
		paid      time.Duration // from start; 0 for never
	}{
		{space, chatA, false, time.Hour}, {work, chatB, true, 2 * time.Hour}, {club, chatC, false, 3 * time.Hour},
		{unpaid, chatU, false, 0},
	} {
		if err := createSpace(ctx, client, session, s.id, s.chat, s.selectAll); err != nil {
			return err
		}
		if s.paid > 0 {
			if err := handler.PayUntil(ctx, f, s.id, start.Add(s.paid)); err != nil {
				return err
			}
		}
	}
	return nil
}

// listPaid lists the Spaces state shows paid for, by id, oldest first.
func listPaid(state *apiv1.GetStateResponse) []string {
	var ids []string
	for _, s := range state.GetSpaces() {
		if s.GetEntitlement() != nil {
			ids = append(ids, s.GetId())
		}
	}
	return ids
}

// A device that holds the current ETag gets 304 Not Modified, and one whose state changed since gets the new
// state under a new ETag, the answer's digest. Another user's change leaves the caller's ETag as it was.
func TestGetStateAnswersNotModifiedUntilTheStateChanges(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	ts := startServer(f)
	t.Cleanup(ts.Close)
	states := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL, connect.WithHTTPGet())
	spacesClient := apiv1connect.NewSpaceServiceClient(ts.Client(), ts.URL)
	sessions := map[string]string{}
	for _, user := range []string{"ana", "ben"} {
		token, _, err := handler.SignIn(ctx, f, user, apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		sessions[user] = token
	}
	ana := sessions["ana"]
	first, header, err := fetchState(ctx, states, ana, "")
	etag := header.Get("Etag")
	if err != nil || first == nil || first.GetUserId() != "ana" || len(first.GetSpaces()) != 0 || !isTagged(first, header) {
		t.Fatalf("a first GetState = %v, ETag %q, %v; want ana's empty state under its digest", first, etag, err)
	}
	if again, header, err := fetchState(ctx, states, ana, etag); err != nil || again != nil || header.Get("Etag") != etag {
		t.Errorf("GetState with the current ETag = %v, ETag %q, %v; want Not Modified", again, header.Get("Etag"), err)
	}

	if err := createSpace(ctx, spacesClient, sessions["ben"], "00000000-0000-4000-8000-00000000000b", chatB,
		true); err != nil {
		t.Fatal(err)
	}
	if again, header, err := fetchState(ctx, states, ana, etag); err != nil || again != nil || header.Get("Etag") != etag {
		t.Errorf("after another user's change, ana's GetState = %v, ETag %q, %v; want Not Modified", again,
			header.Get("Etag"), err)
	}

	if err := createSpace(ctx, spacesClient, ana, space, chatA, false); err != nil {
		t.Fatal(err)
	}
	changed, header, err := fetchState(ctx, states, ana, etag)
	newer := header.Get("Etag")
	if err != nil || changed == nil || newer == etag || !isTagged(changed, header) ||
		changed.GetStateVersion() <= first.GetStateVersion() || len(changed.GetSpaces()) != 1 ||
		changed.GetSpaces()[0].GetId() != space || len(changed.GetSpaces()[0].GetChats()) != 1 {
		t.Fatalf("after ana's Create, GetState with the old ETag = %v, ETag %q, %v; want her Space under a later "+
			"version", changed, newer, err)
	}
	if again, header, err := fetchState(ctx, states, ana, `"0", W/`+newer); err != nil || again != nil ||
		header.Get("Etag") != newer {
		t.Errorf("GetState with a list holding the current ETag, weak = %v, ETag %q, %v; want Not Modified", again,
			header.Get("Etag"), err)
	}
}

// A POST, which no cache keeps, always answers the state, whatever ETag it carries.
func TestGetStateOverPostAnswersTheState(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	ts := startServer(f)
	t.Cleanup(ts.Close)
	token, _, err := handler.SignIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	post := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL)
	res, header, err := fetchState(ctx, post, token, "*")
	if err != nil || res == nil || !isTagged(res, header) {
		t.Errorf("GetState over POST with If-None-Match * = %v, ETag %q, %v; want the state", res, header.Get("Etag"),
			err)
	}
}

// No two users share an ETag, even at one version: a device that holds one user's state and asks as another, here
// both never changed, gets the other's state under a tag of its own, never a 304 that keeps the first user's.
func TestAnotherUsersETagAnswersTheCallersState(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	f := control.Open(t)
	ts := startServer(f)
	t.Cleanup(ts.Close)
	states := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL, connect.WithHTTPGet())
	sessions := map[string]string{}
	for _, user := range []string{"ana", "ben"} {
		token, _, err := handler.SignIn(ctx, f, user, apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		sessions[user] = token
	}
	anas, header, err := fetchState(ctx, states, sessions["ana"], "")
	if err != nil || anas == nil {
		t.Fatalf("ana's GetState = %v, %v; want her state", anas, err)
	}
	held := header.Get("Etag")
	bens, header, err := fetchState(ctx, states, sessions["ben"], held)
	if err != nil || bens.GetUserId() != "ben" || bens.GetStateVersion() != anas.GetStateVersion() ||
		header.Get("Etag") == held || !isTagged(bens, header) {
		t.Errorf("ben's GetState with ana's ETag %q = %v, ETag %q, %v; want his state at her version, under his own",
			held, bens, header.Get("Etag"), err)
	}
}

// A paid period's end changes GetState's answer and its ETag with no write: the ETag a device holds answers
// anew, without the Space that lapsed and what it funded, under the same version. Select All is funded as Select All
// while its Space is paid for, and a Space never paid for funds none of its chats. Each answer's max-age stops at the
// next end, a 304's too.
func TestALapseChangesTheAnswerAndItsETagWithNoWrite(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		ctx := t.Context()
		f := control.Open(t)
		ts := endpoint.ServeInMemory(t, mountMux(f), logging.New(io.Discard))
		states := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL, connect.WithHTTPGet())
		spacesClient := apiv1connect.NewSpaceServiceClient(ts.Client(), ts.URL)
		ana, _, err := handler.SignIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		if err := makeLapsing(ctx, f, spacesClient, ana, start); err != nil {
			t.Fatal(err)
		}
		var version uint64
		etag := ""
		for _, step := range []struct {
			name      string
			at        time.Duration // from start
			anew      bool          // whether it answers the state, or Not Modified
			paid      []string
			selectAll bool
			keys      []string
			until     time.Duration // the earliest end it counts, from start; 0 for none
			maxAge    time.Duration
		}{
			{"the first read", 0, true, []string{space, work, club}, true, nil, time.Hour, state.MaxAge},
			{"again at once", 0, false, nil, false, nil, time.Hour, state.MaxAge},
			{"90.5 s before the first end", time.Hour - 90500*time.Millisecond, false, nil, false, nil, time.Hour,
				90 * time.Second},
			{"once the first Space lapses, though Select All funds the same", time.Hour, true, []string{work, club},
				true, nil, 2 * time.Hour, state.MaxAge},
			{"once Select All's Space lapses", 2 * time.Hour, true, []string{club}, false, []string{chatC},
				3 * time.Hour, state.MaxAge},
			{"once the last end passes", 3 * time.Hour, true, nil, false, nil, 0, state.MaxAge},
			{"later, with no end to come", 4 * time.Hour, false, nil, false, nil, 0, state.MaxAge},
		} {
			time.Sleep(time.Until(start.Add(step.at)))
			res, header, err := fetchState(ctx, states, ana, etag)
			if err != nil {
				t.Fatalf("%s: %v", step.name, err)
			}
			until := time.Time{}
			if step.until > 0 {
				until = start.Add(step.until)
			}
			if !step.anew {
				if res != nil || header.Get("Etag") != etag {
					t.Errorf("%s: GetState with the ETag held = %v, ETag %q; want Not Modified", step.name, res,
						header.Get("Etag"))
				}
			} else {
				if version == 0 {
					version = res.GetStateVersion()
				}
				if res == nil || res.GetStateVersion() != version || header.Get("Etag") == etag || !isTagged(res, header) {
					t.Fatalf("%s: GetState with ETag %q = %v, ETag %q; want the state anew at version %d, under its "+
						"digest", step.name, etag, res, header.Get("Etag"), version)
				}
				if !slices.Equal(listPaid(res), step.paid) || res.GetFunded().GetSelectAll() != step.selectAll ||
					!slices.Equal(res.GetFunded().GetKeys(), step.keys) {
					t.Errorf("%s: GetState shows %q paid for, funding %v; want %q paid for, Select All %v and keys %q",
						step.name, listPaid(res), res.GetFunded(), step.paid, step.selectAll, step.keys)
				}
				etag = header.Get("Etag")
			}
			if got := parseMaxAge(header); got != step.maxAge || step.until > 0 && got > time.Until(until) {
				t.Errorf("%s: max-age %v; want %v, never past the earliest end, %v away", step.name, got, step.maxAge,
					time.Until(until))
			}
		}
	})
}

// An answer's max-age is MaxAge, or the time to the earliest end of a paid period it counts, in whole seconds rounded
// down, whichever is less: never past that end. A period that ended counts for nothing, nor does one with no end.
func TestMaxAgeNeverPassesTheEarliestEnd(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		ends []time.Duration // each Space's paid period, ending this long from now; 0 for no end
		want time.Duration
	}{
		"no Space":                              {nil, state.MaxAge},
		"a period with no end":                  {[]time.Duration{0}, state.MaxAge},
		"the earliest end beyond MaxAge":        {[]time.Duration{3 * time.Hour, time.Hour}, state.MaxAge},
		"the earliest end within MaxAge":        {[]time.Duration{3 * time.Hour, 90500 * time.Millisecond}, 90 * time.Second},
		"an end under a second away":            {[]time.Duration{500 * time.Millisecond}, 0},
		"an end that passed beside one to come": {[]time.Duration{-time.Hour, 90 * time.Second}, 90 * time.Second},
		"no end beside one to come":             {[]time.Duration{0, 90 * time.Second}, 90 * time.Second},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				ctx := t.Context()
				f := control.Open(t)
				ts := endpoint.ServeInMemory(t, mountMux(f), logging.New(io.Discard))
				states := apiv1connect.NewStateServiceClient(ts.Client(), ts.URL, connect.WithHTTPGet())
				spacesClient := apiv1connect.NewSpaceServiceClient(ts.Client(), ts.URL)
				ana, _, err := handler.SignIn(ctx, f, "ana", apiv1.Provider_PROVIDER_DEV)
				if err != nil {
					t.Fatal(err)
				}
				earliest := time.Duration(0)
				for i, end := range tc.ends {
					id := "00000000-0000-4000-8000-0000000000" + strconv.Itoa(10+i)
					if err := createSpace(ctx, spacesClient, ana, id, chatA, false); err != nil {
						t.Fatal(err)
					}
					if end == 0 {
						err = f.Write(ctx, func(tx *sql.Tx) error { return controldb.New(tx).GrantEntitlement(ctx, id) })
					} else {
						err = handler.PayUntil(ctx, f, id, time.Now().Add(end))
					}
					if err != nil {
						t.Fatal(err)
					}
					if end > 0 && (earliest == 0 || end < earliest) {
						earliest = end
					}
				}
				_, header, err := fetchState(ctx, states, ana, "")
				if got := parseMaxAge(header); err != nil || got != tc.want || earliest > 0 && got > earliest {
					t.Errorf("max-age %v, %v; want %v, never past the earliest end, %v away", got, err, tc.want, earliest)
				}
			})
		})
	}
}

// If-None-Match names the ETag when any tag of its list does, weak or strong, or when it is "*".
func TestMatchesETagReadsEveryTagOfTheList(t *testing.T) {
	t.Parallel()
	const etag = `"7"`
	for header, want := range map[string]bool{
		`"7"`:              true,
		`W/"7"`:            true,
		`"6", "7"`:         true,
		` "6" ,W/"7" `:     true,
		`*`:                true,
		`"6"`:              false,
		`"77"`:             false,
		`7`:                false,
		``:                 false,
		`"6", W/"8", "70"`: false,
	} {
		t.Run(header, func(t *testing.T) {
			t.Parallel()
			if got := state.MatchesETag(header, etag); got != want {
				t.Errorf("MatchesETag(%q, %s) = %v, want %v", header, etag, got, want)
			}
		})
	}
}
