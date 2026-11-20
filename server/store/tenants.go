package store

import (
	"context"
	"errors"
	"sync"

	"telephone.computer/shared/sqltx"
)

// Tenants are the tenant files open in a data directory, one handle each, so each file has one writer connection
// however many of the server's runs and reads hold it at once (RFC §7.2). A handle closes once its last holder lets go,
// so an idle user holds no file open. The server keeps one Tenants, so closing a user's file for erasure closes it for
// every holder.
type Tenants struct {
	dir   string
	mu    sync.Mutex
	files map[string]*held
	// closed are the users whose files Close closed for erasure, which Open refuses.
	closed map[string]bool
}

// held is one open tenant file and how many hold it.
type held struct {
	file  *sqltx.File
	holds int
	// gone is closed once the last holder has let go and the file is closed.
	gone chan struct{}
}

// ErrClosed refuses to open a tenant file that Close closed for its user's erasure.
var ErrClosed = errors.New("store: the tenant file is closed for its erasure")

// NewTenants returns the tenant files of the data directory dir, none open yet. The server's one is Data's, which Open
// makes; another is a test's, over a data directory it did not open.
func NewTenants(dir string) *Tenants {
	return &Tenants{dir: dir, files: map[string]*held{}, closed: map[string]bool{}}
}

// Open opens user's tenant file, creating and migrating it if need be (OpenTenant), or shares the handle open already,
// and returns it with its release, which each holder calls once: the last closes the file and returns what Close did.
// user is a session's (session.CallerOf), which the gate read from a device row, never a request's field.
func (t *Tenants) Open(ctx context.Context, user string) (*sqltx.File, func() error, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.closed[user] {
		return nil, nil, ErrClosed
	}
	h := t.files[user]
	if h == nil {
		f, err := OpenTenant(ctx, TenantPath(t.dir, user))
		if err != nil {
			return nil, nil, err
		}
		h = &held{file: f, gone: make(chan struct{})}
		t.files[user] = h
	}
	h.holds++
	return h.file, func() error { return t.release(user, h) }, nil
}

// release lets go of one hold on h, user's, closing its file when it was the last.
func (t *Tenants) release(user string, h *held) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if h.holds--; h.holds > 0 {
		return nil
	}
	delete(t.files, user)
	defer close(h.gone)
	return h.file.Close()
}

// Close closes user's tenant file for its erasure (RFC §7.7): from now on Open refuses it with ErrClosed, so nothing
// recreates the file once erasure removes it. It returns once every holder has let go and the file is closed, or with
// ctx's error if ctx ends first. The file stays closed to Open either way, so a retry waits only for the holders left.
// Nothing reopens it after a restart either: the deletion ended the user's sessions, and their id is never reused.
func (t *Tenants) Close(ctx context.Context, user string) error {
	t.mu.Lock()
	t.closed[user] = true
	h := t.files[user]
	t.mu.Unlock()
	if h == nil {
		return nil
	}
	select {
	case <-h.gone:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
