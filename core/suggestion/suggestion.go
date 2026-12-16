// Package suggestion serves SuggestionService: the user's own ask for a message's reply options, which the memory
// windows send to our server (Sync.Ask). The options a Space made for everyone reach the timeline's rows instead
// (core/store's ObserveTimeline). It reads what Start opened through the function New is given, so it makes no
// lifecycle call.
package suggestion

import (
	"context"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coresync "telephone.computer/core/sync"
)

// Service is SuggestionService over the memory windows loadSync returns. Its methods are safe to call concurrently.
type Service struct {
	// loadSync returns the memory windows, or an error before Start or in a core that names no server.
	loadSync func() (*coresync.Sync, error)
}

func New(loadSync func() (*coresync.Sync, error)) *Service {
	return &Service{loadSync: loadSync}
}

// Ask answers the user's ask for options for a message, as Sync.Ask does.
func (s *Service) Ask(ctx context.Context, req *corev1.AskRequest) (*corev1.AskResponse, error) {
	windows, err := s.loadSync()
	if err != nil {
		return nil, err
	}
	return windows.Ask(ctx, req)
}
