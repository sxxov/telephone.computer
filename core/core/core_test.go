package core

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Start opens core.sqlite in a data directory that exists, and fails when the directory does not exist.
func TestStartFailsWhenTheDataDirectoryDoesNotExist(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		dir     func(t *testing.T) string
		started bool
	}{
		"an existing directory": {func(t *testing.T) string { return t.TempDir() }, true},
		"a missing directory":   {func(t *testing.T) string { return filepath.Join(t.TempDir(), "missing") }, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := New(nil)
			_, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: tc.dir(t)})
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
		})
	}
}

// The timeline comes from the core.sqlite that Start opened, and only after Start; a second Start fails.
func TestAStartedCoreObservesItsStoreAndStartsOnce(t *testing.T) {
	t.Parallel()
	c := New(nil)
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
