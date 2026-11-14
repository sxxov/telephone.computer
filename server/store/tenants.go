package store

import (
	"context"
	"sync"

	"telephone.computer/shared/sqltx"
)

// Tenants are the tenant files open in a data directory, one handle each, so each file has one writer connection
// however many of the server's runs and reads hold it at once (RFC §7.2). A handle closes once its last holder lets go,
// so an idle user holds no file open.
type Tenants struct {
	dir   string
	mu    sync.Mutex
	files map[string]*held
}

// held is one open tenant file and how many hold it.
type held struct {
	file  *sqltx.File
	holds int
}

// NewTenants returns the tenant files of the data directory dir, none open yet.
func NewTenants(dir string) *Tenants { return &Tenants{dir: dir, files: map[string]*held{}} }

// Open opens user's tenant file, creating and migrating it if need be (OpenTenant), or shares the handle open already,
// and returns it with its release, which each holder calls once: the last closes the file and returns what Close did.
// user is a session's (session.CallerOf), which the gate read from a device row, never a request's field.
func (t *Tenants) Open(ctx context.Context, user string) (*sqltx.File, func() error, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	h := t.files[user]
	if h == nil {
		f, err := OpenTenant(ctx, TenantPath(t.dir, user))
		if err != nil {
			return nil, nil, err
		}
		h = &held{file: f}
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
	return h.file.Close()
}
