// Package tenant is one user's tenant file, /data/tenants/<uuid>.db (RFC §7.2): memories, citations and the processed
// set. Its schema is the numbered SQL files here, which shared/sqltx applies to every tenant file at boot and to
// each new file when it is created.
package tenant

import "embed"

// Migrations are a tenant file's numbered SQL files, for sqltx.Up.
//
//go:embed [0-9]*.sql
var Migrations embed.FS
