// Package store is core.sqlite (RFC §5.2): what the user sees, the outbox and the upload queue. Its schema is the
// numbered SQL files here, which shared/migrate applies when the core starts.
package store

import "embed"

// Migrations are core.sqlite's numbered SQL files, for migrate.Up.
//
//go:embed *.sql
var Migrations embed.FS
