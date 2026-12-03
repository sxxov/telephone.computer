// Package message serves MessageService: what the user does to one message of a chat's timeline, which reaches its
// network through the Matrix side's outbox. It reads what Start opened through the functions New is given, so it makes
// no lifecycle call.
package message

import (
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
)

// Service is MessageService over what its reads return. Its methods are safe to call concurrently.
type Service struct {
	// UnimplementedMessageService fails each method Service does not define with errors.ErrUnsupported, so an app sees
	// the gap at once.
	corev1.UnimplementedMessageService
	// loadStore returns core.sqlite, or the lifecycle's ErrNotStarted before Start.
	loadStore func() (*store.Store, error)
	// loadMatrix returns the network's Matrix side, or the lifecycle's ErrNotStarted while there is none.
	loadMatrix func() (*bridge.Connector, error)
}

// New makes the message service, which reads through loadStore and loadMatrix.
func New(loadStore func() (*store.Store, error), loadMatrix func() (*bridge.Connector, error)) *Service {
	return &Service{loadStore: loadStore, loadMatrix: loadMatrix}
}
