package network

import (
	"context"
	"database/sql"

	"telephone.computer/core/store"
	"telephone.computer/shared/harness/templates"
)

// Database is the template of a network's own SQLite file, the one bridgev2 and its connector write, opened as the app
// opens it (store.OpenNetwork): WAL, foreign keys and secure_delete. A file a test opens otherwise drifts from the app's
// unseen, and in SQLite's default rollback journal each autocommit insert creates, syncs and deletes a journal file:
// a link's 800 prekey inserts took seconds of kernel time a case, which a loaded host stretched toward the test's stop.
var Database = templates.New(func(_ context.Context, path string) (*sql.DB, error) {
	return store.OpenNetwork(path)
})
