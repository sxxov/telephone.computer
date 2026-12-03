package replica

import (
	"context"

	"connectrpc.com/connect"

	"telephone.computer/shared/logging"
)

// Hold returns once the bucket holds every write committed to user's tenant file before the call: it copies the file
// now, as a pass would, rather than leaving it to the next tenant pass, up to TenantsEvery away. A call that deletes
// content answers only then, so that a restore never brings the content back (RFC §7.2). The copy holds the key's
// lock, so it follows any pass or erasure of the file in flight, and a file erased already is nothing to hold. When the
// copy fails, or takes over LandedWithin, Hold logs why and returns a *connect.Error made for the call, Unavailable,
// wrapping ErrNotHeld: the change stands, and a retry copies the file again. It returns ctx's error should ctx end
// first.
func (r *Replica) Hold(ctx context.Context, user string) error {
	copying, cancel := context.WithTimeout(ctx, LandedWithin)
	defer cancel()
	tmp, err := r.ensureSnapshots()
	if err == nil {
		_, err = r.copyKey(copying, tmp, FormatTenantKey(user))
	}
	switch {
	case err == nil:
		return nil
	case ctx.Err() != nil:
		return ctx.Err()
	}
	r.logger.ErrorContext(ctx, Failed, logging.Attr.LogSet(TenantsSet), logging.Attr.LogErr(err))
	return connect.NewError(connect.CodeUnavailable, ErrNotHeld)
}
