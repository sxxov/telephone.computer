package store

import corev1 "telephone.computer/core/api/gen/core/v1"

// InFlight is the pair of statuses of a send the outbox still owns (RFC §8.4, pending sends): on its way, and waiting
// for the network. SentPart and FailPart bind both (status IN (@pending, @waiting)), so a part leaves them once.
func InFlight() (pending, waiting corev1.MessageStatus) {
	return corev1.MessageStatus_MESSAGE_STATUS_PENDING, corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
}

// IsInFlight reports whether a send in status is one the outbox still owns (InFlight).
func IsInFlight(status corev1.MessageStatus) bool {
	pending, waiting := InFlight()
	return status == pending || status == waiting
}
