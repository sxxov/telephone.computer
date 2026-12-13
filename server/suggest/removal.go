package suggest

// Removal is what a tenant change did to what its invalidation guards, which decides how FinishInvalidation ends it.
type Removal int

const (
	// Superseded is a supersession or a real reply: the rows go with a plain write, and no phone is rung, since a stale
	// option leaks nothing and the next open refreshes it.
	Superseded Removal = iota
	// Edited is an edit of a source or of a target: the rows go, and control.db's WAL is truncated (security condition
	// 1), with no phone rung, as for a supersession.
	Edited
	// Deleted is a delete of sources or memories: as Edited, and every member of each Space a row went from is rung, so
	// their phones drop the options it held (C12, RFC §7.8).
	Deleted
)
