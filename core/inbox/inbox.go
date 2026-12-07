// Package inbox serves InboxService: the chat list across every account, from core.sqlite. It reads what Start opened
// through the functions New is given, so it makes no lifecycle call.
package inbox

import (
	"context"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
)

// errNoLimit is a list whose request names no limit: the screen says how many chats it holds, so the core never picks.
var errNoLimit = errors.New("observe inbox: the request names no limit")

// errSpaceInArchive is a request for a Space's archived chats: an archived chat is in the archive alone, so no screen
// asks for it in a Space.
var errSpaceInArchive = errors.New("observe inbox: the request names a Space and the archive")

// Service is InboxService over what its reads return. Its methods are safe to call concurrently.
type Service struct {
	// UnimplementedInboxService fails each method Service does not define with errors.ErrUnsupported, so an app sees
	// the gap at once.
	corev1.UnimplementedInboxService
	// loadStore returns core.sqlite, or the lifecycle's ErrNotStarted before Start.
	loadStore func() (*store.Store, error)
	// listNetworkNames names each network the core runs, by its id.
	listNetworkNames func() map[string]string
}

func New(loadStore func() (*store.Store, error), listNetworkNames func() map[string]string) *Service {
	return &Service{loadStore: loadStore, listNetworkNames: listNetworkNames}
}

// ObserveInbox sends the complete first snapshot of the chat list from core.sqlite, then its keyed changes as writes
// commit and as timed mutes end, until ctx ends. Each row's network is named as the connector the core runs for it
// names itself. A request with no limit, or with a Space key and the archive, is refused.
func (s *Service) ObserveInbox(ctx context.Context, req *corev1.ObserveInboxRequest,
	send func(*corev1.ObserveInboxResponse) error,
) error {
	if req.GetLimit() == 0 {
		return errNoLimit
	}
	if req.GetSpaceKey() != "" && req.GetFilter() == corev1.InboxFilter_INBOX_FILTER_ARCHIVED {
		return errSpaceInArchive
	}
	st, err := s.loadStore()
	if err != nil {
		return err
	}
	return st.ObserveInbox(ctx, req, s.listNetworkNames(), send)
}

// ObserveInboxCounts sends the complete first snapshot of the counts the list's screen draws beside its rows, then
// their keyed changes as writes commit, until ctx ends.
func (s *Service) ObserveInboxCounts(ctx context.Context, _ *corev1.ObserveInboxCountsRequest,
	send func(*corev1.ObserveInboxCountsResponse) error) error {
	st, err := s.loadStore()
	if err != nil {
		return err
	}
	return st.ObserveInboxCounts(ctx, send)
}
