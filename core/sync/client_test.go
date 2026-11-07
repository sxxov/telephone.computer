package sync

import (
	"errors"
	"net/http"
	"slices"
	gosync "sync"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"

	apiv1 "telephone.computer/shared/gen/api/v1"

	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
)

// bearers passes each request on to next, and keeps its Authorization header: httpstub matches no header.
type bearers struct {
	next http.RoundTripper
	mu   gosync.Mutex
	seen []string
}

func (b *bearers) RoundTrip(req *http.Request) (*http.Response, error) {
	b.mu.Lock()
	b.seen = append(b.seen, req.Header.Get("Authorization"))
	b.mu.Unlock()
	return b.next.RoundTrip(req)
}

// hanging is a server that never answers: each request waits until its context ends.
type hanging struct{}

func (hanging) RoundTrip(req *http.Request) (*http.Response, error) {
	<-req.Context().Done()
	return nil, req.Context().Err()
}

func TestTheClientCallsWithTheSessionWithinItsDeadline(t *testing.T) {
	t.Parallel()
	// A live window in the foreground, which may wait 20 s for its summary.
	req := upload("3EB0A1")
	req.WaitMs = 20_000
	receipt := &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Receipt{Receipt: &apiv1.WindowReceipt{}}}
	acknowledged, err := answer(req, receipt)
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		host      host
		exchanges []httpstub.Exchange
		hang      bool
		want      error         // nil: the receipt
		bearers   []string      // the Authorization each request carried
		took      time.Duration // how long the call took, to the second
	}{
		"an upload carries the session and the window, and reads the receipt": {
			host: host{token: "session-" + logtest.Sentinel}, exchanges: []httpstub.Exchange{acknowledged},
			bearers: []string{"Bearer session-" + logtest.Sentinel},
		},
		"signed out, nothing is sent": {host: host{}, want: ErrSignedOut},
		"a keychain that cannot be read fails the call, and is not signed out": {
			host: host{token: "t", locked: true}, want: errLocked,
		},
		"a server that does not answer is given up at the deadline": {
			host: host{token: "t"}, hang: true, want: errDeadline,
			bearers: []string{"Bearer t"}, took: callOverhead + 20*time.Second,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				seen := &bearers{next: httpstub.New(t, tc.exchanges...).Transport}
				if tc.hang {
					seen.next = hanging{}
				}
				client := NewClient(&http.Client{Transport: seen}, server, tc.host.client())
				start := time.Now()
				got, err := client.UploadWindow(t.Context(), req)
				switch {
				case tc.want == nil && (err != nil || !proto.Equal(got, receipt)):
					t.Errorf("UploadWindow = %v, %v; want the receipt", got, err)
				case tc.want != nil && !errors.Is(err, tc.want):
					t.Errorf("UploadWindow = %v, %v; want %v", got, err, tc.want)
				}
				if took := time.Since(start).Truncate(time.Second); took != tc.took {
					t.Errorf("the call took %v, want %v", took, tc.took)
				}
				if !slices.Equal(seen.seen, tc.bearers) {
					t.Errorf("the requests carried %q, want %q", seen.seen, tc.bearers)
				}
			})
		})
	}
}
