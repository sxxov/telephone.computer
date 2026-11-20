package store_test

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/store"
)

// held opens ana's tenant file in a new data directory's Tenants, and returns them, the file's path and the hold's
// release.
func held(t *testing.T) (*store.Tenants, string, func() error) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, store.TenantsName), 0o700); err != nil {
		t.Fatal(err)
	}
	tenants := store.NewTenants(dir)
	_, release, err := tenants.Open(t.Context(), "ana")
	if err != nil {
		t.Fatal(err)
	}
	return tenants, store.TenantPath(dir, "ana"), release
}

// Closing a user's tenant file for erasure waits for whoever holds it, then refuses every later open, so nothing
// recreates the file once erasure removes it. Another user's file still opens.
func TestClosingATenantFileWaitsForItsHoldersAndRefusesReopening(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		tenants, path, release := held(t)
		closed := make(chan error, 1)
		go func() { closed <- tenants.Close(t.Context(), "ana") }()
		synctest.Wait()
		select {
		case err := <-closed:
			t.Fatalf("Close returned %v while the file was held", err)
		default:
		}
		if _, _, err := tenants.Open(t.Context(), "ana"); !errors.Is(err, store.ErrClosed) {
			t.Fatalf("Open while closing: %v, want ErrClosed", err)
		}
		if err := release(); err != nil {
			t.Fatal(err)
		}
		if err := <-closed; err != nil {
			t.Fatal(err)
		}
		if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
		if _, _, err := tenants.Open(t.Context(), "ana"); !errors.Is(err, store.ErrClosed) {
			t.Fatalf("Open once closed: %v, want ErrClosed", err)
		}
		if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("the file came back: %v", err)
		}
		_, other, err := tenants.Open(t.Context(), "ben")
		if err != nil {
			t.Fatal(err)
		}
		if err := other(); err != nil {
			t.Fatal(err)
		}
	})
}

// A close that a holder outlasts returns its context's end and stays closed: the holder keeps its file until it lets
// go, and a second close, the erasure step's retry, returns once it has.
func TestAClosePastItsContextReturnsItsEndAndStaysClosed(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		tenants, _, release := held(t)
		ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
		defer cancel()
		if err := tenants.Close(ctx, "ana"); !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("Close: %v, want the context's end", err)
		}
		if _, _, err := tenants.Open(t.Context(), "ana"); !errors.Is(err, store.ErrClosed) {
			t.Fatalf("Open: %v, want ErrClosed", err)
		}
		if err := release(); err != nil {
			t.Fatal(err)
		}
		if err := tenants.Close(t.Context(), "ana"); err != nil {
			t.Fatal(err)
		}
	})
}
