// Package store is core.sqlite (RFC §5.4): the single truth for everything a screen shows. Its schema is the numbered
// SQL files here, which Open applies through shared/migrate; its queries are queries.sql, which sqlc types into gen/.
// One writer connection writes it and a pool of WAL readers reads it; observed queries answer with a snapshot, then
// keyed changes. The UI never opens the file.
package store

import "embed"

// Migrations are core.sqlite's numbered SQL files, for migrate.Up. queries.sql beside them is not one.
//
//go:embed [0-9]*.sql
var Migrations embed.FS
