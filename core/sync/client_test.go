package sync

import (
	"errors"
	"net/http"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"

	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
)

// bearers is the Authorization each request stub was sent carried.
func bearers(stub *http.Client) []string {
	var out []string
	for _, sent := range httpstub.SentTo(stub) {
		out = append(out, sent.Authorization)
	}
	return out
}

func TestTheClientCallsWithTheSessionWithinItsDeadline(t *testing.T) {
	t.Parallel()
	// A live window in the foreground, which may wait for its summary.
	req := upload("3EB0A1")
	req.WaitMs = uint32(liveWait / time.Millisecond)
	acknowledged, err := answer(req, receipt)
	if err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		host      host
		exchanges []httpstub.Exchange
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
			host: host{token: "t"}, exchanges: []httpstub.Exchange{httpstub.Hung(acknowledged)}, want: errDeadline,
			bearers: []string{"Bearer t"}, took: callOverhead + liveWait,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				stub := httpstub.New(t, tc.exchanges...)
				client := NewClient(stub, server, tc.host.client())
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
				if got := bearers(stub); !slices.Equal(got, tc.bearers) {
					t.Errorf("the requests carried %q, want %q", got, tc.bearers)
				}
			})
		})
	}
}
