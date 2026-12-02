// Package migrations holds the arch tests over every database's migrations (RFC §8.2): every directory holding a
// store's SQL files is a database it checks; each database's files are named NNNN_words.sql and numbered from 0001
// without a gap, since shared/database numbers them by their order; each database migrates from empty; every enum CHECK
// in the schema it ends with lists exactly the names its enum's generated Value stores; every name tagged
// /* enum <name> */ there, as a trigger's body tags a name it compares with an enum column, is one of those names, and
// no tag tags anything else; and sqlc.yaml overrides each such column to the enum's Go type, so the rows sqlc generates
// carry the enum; and every FTS5 table names tokenizer.Tokenizer, which the text its index holds is written
// for. A migration copies the CHECK from the enums.sql that tools/cmd/codegen generates beside each schema
// package's Go types: shared/gen's for the server API, core/api/gen's for the core API, and server/gen's for the
// server's own types.
package migrations
