// Package authzcheck holds the arch tests that server/authz is the one door of Space authorization (RFC §7.6): outside
// it, nothing that ships reads space_members or space_assignments. The queries that read them are server/authz's own,
// generated into its internal/gen, so Go lets no other package call them. Each query of every other entry of sqlc.yaml
// over control.db's schema, controldb's and any added after it, is asked of SQLite: prepared on the migrated control.db
// under an authorizer, it fails when SQLite reports that it reads a guarded table, unless it writes that table, holds
// no SELECT and returns no rows, so that a write's row count is all its caller learns, as server/spaces uses it. No
// view or trigger of control.db names a guarded table: hand-written SQL could read one through a view, and a trigger
// could copy its rows into a table anyone reads. A string in product code outside server/authz that names one is the
// analyzer tools/analyzers/guardedtable's to report. Writes stay with the packages that make them, each behind
// authz.Check. Tests are left out: they decide nothing that ships.
package authzcheck
