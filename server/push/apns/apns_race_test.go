package apns_test

import (
	"net/http"
	"slices"
	"sync"
	"testing"
	"testing/synctest"

	"telephone.computer/server/harness/apple"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/stub"
)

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
				if err := s.Send(t.Context(), production, "tok-1", &apiv1.Doorbell{Login: "abc"}); err != nil {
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
