package store

import (
	corev1 "telephone.computer/core/api/gen/core/v1"
)

// ReadRetryableStatuses is the pair of statuses of a send the outbox let go that the user can Retry: one the network
// refused temporarily, and one whose hand-over was cut off before the network answered. Its row keeps naming its
// staged file, which the bridge's sweep and a chat's erase read by these statuses.
func ReadRetryableStatuses() (failed, unknown corev1.MessageStatus) {
	return corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE, corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN
}

// IsRetryable reports whether a send in status is one the user can Retry (ReadRetryableStatuses).
func IsRetryable(status corev1.MessageStatus) bool {
	failed, unknown := ReadRetryableStatuses()
	return status == failed || status == unknown
}
