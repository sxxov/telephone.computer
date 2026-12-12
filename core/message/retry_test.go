package message

import (
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
)

// Before Start, a Retry fails as the store's read does; a key that names no message fails with store.ErrNoMessage
// before it reaches the Matrix side; a key that names one goes on to the Matrix side, which decides whether it can go
// again.
func TestARetryReadsItsMessageBeforeItReachesTheMatrixSide(t *testing.T) {
	t.Parallel()
	unstarted := New(func() (*store.Store, error) { return nil, errNotStarted },
		func() (*bridge.Connector, error) { return nil, errNotStarted })
	if _, err := unstarted.Retry(t.Context(), &corev1.RetryRequest{MessageKey: "1"}); !errors.Is(err, errNotStarted) {
		t.Errorf("Retry before Start: %v, want the store's read's error", err)
	}
	c, rows := openService(t)
	for name, tc := range map[string]struct {
		key  string
		want error
	}{
		"a send the network has not accepted": {key: rows.pending, want: errNotStarted},
		"a key that names no row":             {key: "999", want: store.ErrNoMessage},
		"a key no timeline row writes":        {key: "m1", want: store.ErrNoMessage},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := c.Retry(t.Context(), &corev1.RetryRequest{MessageKey: tc.key})
			if !errors.Is(err, tc.want) || got != nil {
				t.Errorf("Retry = %v, %v; want %v", got, err, tc.want)
			}
		})
	}
}
