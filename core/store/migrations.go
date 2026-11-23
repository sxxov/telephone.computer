package store

import "embed"

// Migrations are core.sqlite's numbered SQL files, for database.Migrate. queries.sql beside them is not one.
//
//go:embed [0-9]*.sql
var Migrations embed.FS
