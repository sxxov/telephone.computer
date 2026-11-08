package core

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/httpstub"
)

// Start opens core.sqlite in a data directory that exists, whether or not it names our server, and fails, opening
// nothing, when the directory does not exist.
func TestStartFailsWhenTheDataDirectoryDoesNotExist(t *testing.T) {
	t.Parallel()
	existing := func(t *testing.T) string { return t.TempDir() }
	for name, tc := range map[string]struct {
		dir     func(t *testing.T) string
		server  string
		started bool
	}{
		"an existing directory": {dir: existing, started: true},
		"a missing directory":   {dir: func(t *testing.T) string { return filepath.Join(t.TempDir(), "missing") }},
		"our server":            {dir: existing, server: "https://api.telephone.test", started: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			// A strict stub with no answers: Start calls nothing on our server.
			c := New(nil, httpstub.New(t).Transport)
			_, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: tc.dir(t), ServerUrl: tc.server})
			if s := c.store.Load(); s != nil {
				t.Cleanup(func() {
					if err := s.Close(); err != nil {
						t.Error(err)
					}
				})
			}
			if started := err == nil; started != tc.started {
				t.Errorf("Start's error %v; want started %t", err, tc.started)
			}
			if opened := c.store.Load() != nil; opened != tc.started {
				t.Errorf("Start opened core.sqlite: %t; want %t", opened, tc.started)
			}
		})
	}
}

// The timeline comes from the core.sqlite that Start opened, and only after Start; a second Start fails.
func TestAStartedCoreObservesItsStoreAndStartsOnce(t *testing.T) {
	t.Parallel()
	c := New(nil, nil)
	request := &corev1.ObserveTimelineRequest{ChatKey: "c", Limit: 50}
	if err := c.ObserveTimeline(t.Context(), request, nil); !errors.Is(err, ErrNotStarted) {
		t.Fatalf("ObserveTimeline before Start: %v, want ErrNotStarted", err)
	}
	dir := t.TempDir()
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := c.store.Load().Close(); err != nil {
			t.Error(err)
		}
	})
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err == nil {
		t.Error("a second Start succeeded")
	}

	ctx, cancel := context.WithCancel(t.Context())
	var first *corev1.ObserveTimelineResponse
	err := c.ObserveTimeline(ctx, request, func(response *corev1.ObserveTimelineResponse) error {
		first = response
		cancel()
		return nil
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("ObserveTimeline ended with %v, want context.Canceled", err)
	}
	if !first.GetSnapshot() || len(first.GetRows()) != 0 {
		t.Errorf("first update %v; want the empty snapshot of a chat the store lacks", first)
	}
}
