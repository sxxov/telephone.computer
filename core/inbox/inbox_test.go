package inbox

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// A list that names no limit is refused before the store is read, so no list is ever cut where its screen did not say.
func TestAnInboxRequestWithNoLimitIsRefused(t *testing.T) {
	t.Parallel()
	read := false
	c := New(func() (*store.Store, error) { read = true; return nil, nil }, func() map[string]string { return nil })
	err := c.ObserveInbox(t.Context(), &corev1.ObserveInboxRequest{Filter: corev1.InboxFilter_INBOX_FILTER_ALL}, nil)
	if !errors.Is(err, errNoLimit) || read {
		t.Errorf("ObserveInbox with no limit = %v, store read %t; want errNoLimit and no read", err, read)
	}
}

// An archived chat is in the archive alone, so a request for a Space's archive is a screen's mistake, refused before the
// store is read.
func TestAnInboxRequestForASpacesArchiveIsRefused(t *testing.T) {
	t.Parallel()
	read := false
	c := New(func() (*store.Store, error) { read = true; return nil, nil }, func() map[string]string { return nil })
	err := c.ObserveInbox(t.Context(), &corev1.ObserveInboxRequest{Filter: corev1.InboxFilter_INBOX_FILTER_ARCHIVED,
		Limit: 10, SpaceKey: "work"}, nil)
	if !errors.Is(err, errSpaceInArchive) || read {
		t.Errorf("ObserveInbox for a Space's archive = %v, store read %t; want errSpaceInArchive and no read", err, read)
	}
}

// The chat list comes from core.sqlite once its read returns it, failing as the read does before Start, and names
// each chat's network as the names the service reads name it; a chat of a network they do not name has no network
// name.
func TestTheInboxNamesEachChatsNetworkAsTheNamesRead(t *testing.T) {
	t.Parallel()
	errNotStarted := errors.New("not started")
	request := &corev1.ObserveInboxRequest{Filter: corev1.InboxFilter_INBOX_FILTER_ALL, Limit: 10}
	unstarted := New(func() (*store.Store, error) { return nil, errNotStarted }, func() map[string]string { return nil })
	if err := unstarted.ObserveInbox(t.Context(), request, nil); !errors.Is(err, errNotStarted) {
		t.Fatalf("ObserveInbox before Start: %v, want the store's read's error", err)
	}
	s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		for _, network := range []string{"testnet", "othernet"} {
			account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: network, LoginID: "account"})
			if err != nil {
				return err
			}
			if _, err := q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: canon.FormatChatKey(network, "account", "c"),
				AccountID: account, Title: network, Capabilities: "{}"}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	c := New(func() (*store.Store, error) { return s, nil },
		func() map[string]string { return map[string]string{"testnet": "Test Net"} })
	ctx, cancel := context.WithCancel(t.Context())
	names := map[string]string{}
	err = c.ObserveInbox(ctx, request, func(response *corev1.ObserveInboxResponse) error {
		for _, row := range response.GetRows() {
			names[row.Title] = row.NetworkName
		}
		cancel()
		return nil
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("ObserveInbox ended with %v, want context.Canceled", err)
	}
	if len(names) != 2 || names["testnet"] != "Test Net" || names["othernet"] != "" {
		t.Errorf("network names by chat %v, want testnet's named Test Net and othernet's unnamed", names)
	}
}
