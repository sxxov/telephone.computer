// Package control is control.db (RFC §7.2): identity, devices, chats, Spaces and everything else that is not one
// user's memories. Its schema is the numbered SQL files here, which shared/migrate applies at boot.
package control

import "embed"

// Migrations are control.db's numbered SQL files, for migrate.Up.
//
//go:embed *.sql
var Migrations embed.FS
