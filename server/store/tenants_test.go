package store_test

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"os"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/store"
)

// holdTenant opens ana's tenant file in the Tenants store.Open hands back with a new data directory, the server's one,
// and returns them, the file's path and the hold's release.
func holdTenant(t *testing.T) (*store.Tenants, string, func() error) {
	dir := t.TempDir()
	data, err := store.Open(t.Context(), dir, boot, keep)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := data.Close(); err != nil {
			t.Error(err)
		}
	})
	tenants := data.Tenants
	_, release, err := tenants.Open(t.Context(), "ana")
	if err != nil {
		t.Fatal(err)
	}
	return tenants, store.FormatTenantFilePath(dir, "ana"), release
}

// The last holder's release closes the tenant file and forgets it.
func TestTheLastTenantReleaseClosesTheFile(t *testing.T) {
	t.Parallel()
	tenants, _, releaseFirst := holdTenant(t)
	ctx := t.Context()
	file, releaseSecond, err := tenants.Open(ctx, "ana")
	if err != nil {
		t.Fatal(err)
	}
	if err := releaseFirst(); err != nil {
		t.Fatal(err)
	}
	shared, releaseShared, err := tenants.Open(ctx, "ana")
	if err != nil {
		t.Fatal(err)
	}
	if shared != file {
		t.Error("Open returned a different file while it was held")
	}
	read := func(*sql.Tx) error { return nil }
	if err := file.Read(ctx, read); err != nil {
		t.Fatalf("the held file could not be read: %v", err)
	}
	if err := errors.Join(releaseSecond(), releaseShared()); err != nil {
		t.Fatal(err)
	}
	if err := file.Read(ctx, read); err == nil {
		t.Error("the file could still be read after its last release")
	}
	reopened, releaseReopened, err := tenants.Open(ctx, "ana")
	if err != nil {
		t.Fatal(err)
	}
	if reopened == file {
		t.Error("Open reused the file after its last release")
	}
	if err := releaseReopened(); err != nil {
		t.Fatal(err)
	}
}

// Closing a user's tenant file for erasure waits for whoever holds it, then refuses every later open, so nothing
// recreates the file once erasure removes it. Another user's file still opens.
func TestClosingATenantFileWaitsForItsHoldersAndRefusesReopening(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		tenants, path, release := holdTenant(t)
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
		tenants, _, release := holdTenant(t)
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
