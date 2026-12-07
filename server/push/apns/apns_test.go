package apns_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"

	"telephone.computer/server/harness/apple"
	"telephone.computer/server/push/apns"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
)

// Every test here runs in a synctest bubble. go-jose builds its JSON encoders in a cache whose first build of a type
// waits on a WaitGroup, and Go's WaitGroup.Wait crashes when a goroutine outside any bubble meets one a bubble made,
// so a test outside a bubble racing one inside fails at random.

// listBearers lists the provider token each send through client carried, in order.
func listBearers(client *http.Client) []string {
	var bearers []string
	for _, sent := range stub.ListSent(client) {
		bearers = append(bearers, sent.Authorization)
	}
	return bearers
}

// A linked account's doorbell rings as an alert: at once, kept four weeks for an offline device, with a generic line
// and mutable-content, which wakes the Notification Service Extension. A server change and a challenge show nothing,
// so they ring in the background, when the device's power allows, and are not kept, so they never displace an alert
// APNs keeps. No send carries an apns-collapse-id, and the payload holds the doorbell beside aps alone, which the core
// decodes as the OS delivers it.
func TestEachDoorbellRingsInItsKindsForm(t *testing.T) {
	t.Parallel()
	background := apple.Form{PushType: "background", Priority: "5", Expiration: "0"}
	for name, tc := range map[string]struct {
		bell *apiv1.Doorbell
		form apple.Form
		aps  string
	}{
		// The bubble's clock starts at 2000-01-01 UTC, 946684800; four weeks later is 949104000.
		"a linked account": {&apiv1.Doorbell{Login: "abc"}, apple.Form{PushType: "alert", Priority: "10",
			Expiration: "949104000"}, `{"alert":{"loc-key":"` + apns.AlertKey + `"},"mutable-content":1}`},
		"a server change": {&apiv1.Doorbell{}, background, `{"content-available":1}`},
		"a challenge":     {&apiv1.Doorbell{Challenge: "proof-me"}, background, `{"content-available":1}`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s, client := apple.New(t, apple.ExpectRing("tok-1", tc.form))
				if err := s.Send(t.Context(), "tok-1", tc.bell); err != nil {
					t.Fatalf("Send = %v", err)
				}
				rung := apple.ReadRings(t, client)
				if len(rung) != 1 || rung[0].Token != "tok-1" || !proto.Equal(rung[0].Doorbell, tc.bell) {
					t.Fatalf("APNs rang %+v, want %v to tok-1", rung, tc.bell)
				}
				var payload map[string]json.RawMessage
				if err := json.Unmarshal(rung[0].Payload, &payload); err != nil {
					t.Fatal(err)
				}
				if keys := slices.Sorted(maps.Keys(payload)); !slices.Equal(keys, []string{"aps", "doorbell"}) {
					t.Errorf("the payload holds %q, want aps and the doorbell alone", keys)
				}
				if aps := string(payload["aps"]); aps != tc.aps {
					t.Errorf("aps is %s, want %s", aps, tc.aps)
				}
			})
		})
	}
}

// A 410, or a 400 whose reason is BadDeviceToken, says no install takes the token; a 400 whose reason is
// DeviceTokenNotForTopic says it is another app's. Any other refusal is our request's or Apple's fault, which the work
// that sent it retries, so it is neither: one payload bug never drops every doorbell. No error quotes the answer
// beyond a reason Apple documents.
func TestASendTellsATokenNoInstallTakesFromARefusal(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		status int
		body   string
		want   error
	}{
		"unregistered": {http.StatusGone, `{"reason":"Unregistered","timestamp":1,"x":"` + sink.Sentinel + `"}`,
			apns.ErrGone},
		"an expired token":           {http.StatusGone, `{"reason":"ExpiredToken"}`, apns.ErrGone},
		"a 410 that names no reason": {http.StatusGone, sink.Sentinel, apns.ErrGone},
		"a token APNs never issued": {http.StatusBadRequest, `{"reason":"BadDeviceToken","x":"` + sink.Sentinel + `"}`,
			apns.ErrGone},
		"another app's token":           {http.StatusBadRequest, `{"reason":"DeviceTokenNotForTopic"}`, apns.ErrForeign},
		"a topic APNs refuses":          {http.StatusBadRequest, `{"reason":"BadTopic"}`, nil},
		"a reason Apple never gave":     {http.StatusBadRequest, `{"reason":"` + sink.Sentinel + `"}`, nil},
		"a 400 that names no reason":    {http.StatusBadRequest, sink.Sentinel, nil},
		"a provider token APNs refuses": {http.StatusForbidden, `{"reason":"InvalidProviderToken"}`, nil},
		"a payload too large":           {http.StatusRequestEntityTooLarge, `{"reason":"PayloadTooLarge"}`, nil},
		"too many requests":             {http.StatusTooManyRequests, `{"reason":"TooManyRequests"}`, nil},
		"APNs down":                     {http.StatusServiceUnavailable, `{"reason":"ServiceUnavailable"}`, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s, _ := apple.New(t, apple.ExpectSend("tok-1", tc.status, tc.body))
				err := s.Send(t.Context(), "tok-1", &apiv1.Doorbell{Login: "abc"})
				if err == nil || tc.want != nil && !errors.Is(err, tc.want) ||
					tc.want == nil && (errors.Is(err, apns.ErrGone) || errors.Is(err, apns.ErrForeign)) {
					t.Fatalf("Send = %v, want an error that is %v", err, tc.want)
				}
				if form, holds := sink.FindSentinel(err.Error()); holds {
					t.Errorf("the error quotes the answer, %s: %v", form, err)
				}
			})
		})
	}
}

// One provider token serves every send for 40 minutes, then a new one is signed: APNs refuses a token over an hour old,
// and one renewed more often than every 20 minutes.
func TestAProviderTokenServesSendsUntilItsLifeEnds(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		delivered := apple.ExpectSend("tok-1", http.StatusOK, apple.Delivered)
		s, client := apple.New(t, delivered, delivered, delivered)
		bell := &apiv1.Doorbell{Login: "abc"}
		for _, wait := range []time.Duration{0, 39 * time.Minute, 2 * time.Minute} {
			time.Sleep(wait)
			if err := s.Send(t.Context(), "tok-1", bell); err != nil {
				t.Fatalf("Send after %v = %v", wait, err)
			}
		}
		bearers := listBearers(client)
		if len(bearers) != 3 || bearers[0] != bearers[1] || bearers[1] == bearers[2] {
			t.Errorf("the sends carried %d tokens, the first two alike: %t, the last new: %t; want one token for 40 "+
				"minutes, then a new one", len(bearers), bearers[0] == bearers[1], bearers[1] != bearers[2])
		}
	})
}

// A send APNs refuses because its provider token expired drops the token, so the next send signs a new one. Any other
// refusal of the token keeps it: signing anew within 20 minutes is itself refused.
func TestOnlyAnExpiredProviderTokenIsSignedAnew(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		reason  string
		renewed bool
	}{
		"expired":   {"ExpiredProviderToken", true},
		"invalid":   {"InvalidProviderToken", false},
		"forbidden": {"Forbidden", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s, client := apple.New(t,
					apple.ExpectSend("tok-1", http.StatusForbidden, `{"reason":"`+tc.reason+`"}`),
					apple.ExpectSend("tok-1", http.StatusOK, apple.Delivered))
				bell := &apiv1.Doorbell{Login: "abc"}
				if err := s.Send(t.Context(), "tok-1", bell); err == nil || errors.Is(err, apns.ErrGone) {
					t.Fatalf("the refused Send = %v, want an error that is not ErrGone", err)
				}
				if err := s.Send(t.Context(), "tok-1", bell); err != nil {
					t.Fatalf("the next Send = %v", err)
				}
				if bearers := listBearers(client); len(bearers) != 2 || (bearers[0] != bearers[1]) != tc.renewed {
					t.Errorf("the next send carried a new token: %t, want %t", bearers[0] != bearers[1], tc.renewed)
				}
			})
		})
	}
}

// Sends racing before any provider token is signed share the one the first signs.
func TestRacingSendsShareOneProviderToken(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const racers = 8
		delivered := apple.ExpectSend("tok-1", http.StatusOK, apple.Delivered)
		s, client := apple.New(t, slices.Repeat([]stub.Exchange{delivered}, racers)...)
		var wg sync.WaitGroup
		for range racers {
			wg.Go(func() {
				if err := s.Send(t.Context(), "tok-1", &apiv1.Doorbell{Login: "abc"}); err != nil {
					t.Errorf("Send = %v", err)
				}
			})
		}
		wg.Wait()
		if bearers := slices.Compact(listBearers(client)); len(bearers) != 1 {
			t.Errorf("%d racing sends carried %d provider tokens, want one", racers, len(bearers))
		}
	})
}

// A send that fails before APNs answers names no device token: the token is in the URL, which net/http's errors quote.
func TestAFailedSendDoesNotQuoteTheDeviceToken(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s, _ := apple.New(t, stub.Hold(apple.ExpectSend(sink.Sentinel, http.StatusOK, apple.Delivered)))
		err := s.Send(t.Context(), sink.Sentinel, &apiv1.Doorbell{Login: "abc"})
		var failed *url.Error
		if !errors.As(err, &failed) {
			t.Fatalf("Send = %v, want net/http's error kept", err)
		}
		if _, holds := sink.FindSentinel(failed.Error()); !holds {
			t.Fatal("net/http's error did not quote the URL")
		}
		for _, output := range []string{err.Error(), fmt.Sprintf("%+v", err), fmt.Sprintf("%#v", err)} {
			if form, holds := sink.FindSentinel(output); holds {
				t.Errorf("the returned error quotes the device token, %s", form)
			}
		}
	})
}

// Printing a Sender after a send, in any of fmt's forms or as JSON, shows neither its provider token nor any part of
// the APNs key.
func TestPrintingASenderShowsNoCredential(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s, client := apple.New(t, apple.ExpectSend("tok-1", http.StatusOK, apple.Delivered))
		if err := s.Send(t.Context(), "tok-1", &apiv1.Doorbell{Login: "abc"}); err != nil {
			t.Fatal(err)
		}
		bearer := strings.TrimPrefix(listBearers(client)[0], "bearer ")
		// Sender has no exported field, so it is marshalled as a field of a value that holds it, as a log attribute's
		// would.
		encoded, err := json.Marshal(struct{ Sender *apns.Sender }{s})
		if err != nil {
			t.Fatal(err)
		}
		for _, printed := range []string{fmt.Sprintf("%v", s), fmt.Sprintf("%+v", s), fmt.Sprintf("%#v", s), string(encoded)} {
			if bearer == "" || strings.Contains(printed, bearer) {
				t.Errorf("printing a Sender shows its provider token: %s", printed)
			}
			for line := range strings.Lines(sensitive.RevealSecret(apple.MakeConfig(t).Key)) {
				if strings.Contains(printed, strings.TrimSpace(line)) {
					t.Errorf("printing a Sender shows the key's PEM line %q: %s", line, printed)
				}
			}
		}
	})
}

// A development build's token rings through APNs' sandbox, the one environment that takes it; production's through
// production.
func TestATokenRingsInItsEnvironment(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		development bool
		host        string
	}{
		"production":  {false, apns.Production},
		"development": {true, apns.Development},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				cfg := apple.MakeConfig(t)
				cfg.Development = tc.development
				client := stub.New(t, stub.Expect(http.MethodPost, tc.host+apns.DevicePath+"tok-1",
					func(http.Header, []byte) error { return nil }, stub.Response{Status: http.StatusOK}))
				if err := apns.New(cfg, client).Send(t.Context(), "tok-1", &apiv1.Doorbell{}); err != nil {
					t.Fatalf("Send = %v", err)
				}
			})
		})
	}
}
