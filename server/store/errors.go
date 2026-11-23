package store

import (
	"errors"
)

// ErrClosed refuses to open a tenant file that Close closed for its user's erasure.
var ErrClosed = errors.New("store: the tenant file is closed for its erasure")
