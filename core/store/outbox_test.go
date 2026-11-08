package store

import (
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// A send is in flight while it is pending or waits for the network, and in no other status: those two alone are the
// outbox's.
func TestASendIsInFlightWhilePendingOrWaiting(t *testing.T) {
	t.Parallel()
	for name, n := range corev1.MessageStatus_value {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			status := corev1.MessageStatus(n)
			want := status == corev1.MessageStatus_MESSAGE_STATUS_PENDING ||
				status == corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
			if got := IsInFlight(status); got != want {
				t.Errorf("IsInFlight(%s) = %t; want %t", status, got, want)
			}
		})
	}
}
