// Package chat serves ChatService: one chat's bar and timeline from core.sqlite, and through the network's Matrix side
// its history sync and the user's sends, which its outbox sends. It reads what Start opened through the functions New
// is given, so it makes no lifecycle call.
package chat

import (
	"context"
	"log/slog"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/host"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/logging"
)

// Service is ChatService over what its reads return. Its methods are safe to call concurrently.
type Service struct {
	// UnimplementedChatService fails each method Service does not define with errors.ErrUnsupported, so an app sees the
	// gap at once.
	corev1.UnimplementedChatService
	// host names the device's time zone, where a timeline ends each run's day.
	host corev1.PlatformHostService
	// loadStore returns core.sqlite, or the lifecycle's ErrNotStarted before Start.
	loadStore func() (*store.Store, error)
	// loadMatrix returns the network's Matrix side, or the lifecycle's ErrNotStarted while there is none.
	loadMatrix func() (*bridge.Connector, error)
	// loadSync returns the memory windows, which ask our server for an observed timeline's suggestions, or an error in a
	// core that names no server.
	loadSync func() (*coresync.Sync, error)
	// listNetworkNames names each network the core runs, by its id.
	listNetworkNames func() map[string]string
	log              *slog.Logger
}

func New(host corev1.PlatformHostService, loadStore func() (*store.Store, error),
	loadMatrix func() (*bridge.Connector, error), loadSync func() (*coresync.Sync, error),
	listNetworkNames func() map[string]string, log *slog.Logger,
) *Service {
	return &Service{host: host, loadStore: loadStore, loadMatrix: loadMatrix, loadSync: loadSync,
		listNetworkNames: listNetworkNames, log: log}
}

// ObserveTimeline sends the complete first snapshot of the chat's window from core.sqlite, then its keyed changes as
// writes commit, until ctx ends. It reads the device's time zone from the host once, as it opens, and ends each run's
// day there.
//
// A host that cannot name the zone opens the timeline in UTC, never fails it: a run's corners are only drawn, and the
// rows are read again at every open, so a wrong zone moves where a run's day ends until the screen opens the chat
// again, and loses nothing.
//
// While it streams, the memory windows hold the window it observes and ask our server for its suggestions, at once as
// the chat opens and again at a foreground or our server's doorbell (Sync.ObserveReplies); the snapshot waits on none
// of it.
func (s *Service) ObserveTimeline(ctx context.Context, req *corev1.ObserveTimelineRequest,
	send func(*corev1.ObserveTimelineResponse) error,
) error {
	st, err := s.loadStore()
	if err != nil {
		return err
	}
	if windows, err := s.loadSync(); err == nil {
		go s.observeReplies(ctx, windows, req)
	}
	zone, err := host.ReadZone(ctx, s.host)
	if err != nil {
		zone = time.UTC
	}
	return st.ObserveTimeline(ctx, req, zone, send)
}

// ObserveChat sends the chat's row as its conversation's bar draws it, from core.sqlite, then its keyed changes as
// writes commit, a timed mute ends or contacts start or stop typing, until ctx ends: none once the chat is gone, so the
// conversation closes. Its network is named as the inbox names it. As it opens, the Matrix side refreshes the chat's
// history from its network, which the row's history then shows.
func (s *Service) ObserveChat(ctx context.Context, req *corev1.ObserveChatRequest,
	send func(*corev1.ObserveChatResponse) error,
) error {
	st, err := s.loadStore()
	if err != nil {
		return err
	}
	var readTyping func(int64) ([]string, <-chan struct{})
	if matrix, err := s.loadMatrix(); err == nil {
		matrix.RefreshHistory(ctx, req.ChatKey)
		readTyping = matrix.ReadTyping
	}
	return st.ObserveChat(ctx, req, s.listNetworkNames(), readTyping, send)
}

// SetHistorySync switches the chat to full sync or back to the default, which its ChatRow's history then shows. A
// full sync runs through the network's Matrix side (bridge's RunHistory) until the chat's start, and resumes after
// the core starts again.
func (s *Service) SetHistorySync(ctx context.Context, req *corev1.SetHistorySyncRequest) (
	*corev1.SetHistorySyncResponse, error,
) {
	matrix, err := s.loadMatrix()
	if err != nil {
		return nil, err
	}
	if err := matrix.SetHistorySync(ctx, req.ChatKey, req.Sync); err != nil {
		return nil, err
	}
	return &corev1.SetHistorySyncResponse{}, nil
}

// observeReplies holds the window req observes with the memory windows until ctx ends, which ask our server for its
// suggestions as it opens (Sync.ObserveReplies). A failed ask is logged by its class alone, never with a word, an id
// or a count, and leaves what the phone holds.
func (s *Service) observeReplies(ctx context.Context, windows *coresync.Sync, req *corev1.ObserveTimelineRequest) {
	release, err := windows.ObserveReplies(ctx, req.ChatKey, req.AnchorKey, req.SpaceKey, int64(req.Limit))
	defer release()
	if err != nil && ctx.Err() == nil {
		s.log.WarnContext(ctx, "the suggestions of an opened chat could not be read", logging.Attr.LogErrClass(err))
	}
	<-ctx.Done()
}
