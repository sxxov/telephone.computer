// Package authzcheck holds the arch test that server/authz is the one door of Space authorization (RFC §7.6): outside
// it, no hand-written Go of the workspace's modules reads space_members or space_assignments. A query of control.db's
// queries.sql reads a table when it names it anywhere but as the table its INSERT, UPDATE or DELETE writes. sqlc gives
// each query a method of its name, and only server/authz calls the methods of the queries that read either table; a
// string outside server/authz may not name either, so no SQL written by hand reads them past the door. Writes stay with
// the packages that make them, each behind authz.Check. Tests are left out: they decide nothing that ships.
package authzcheck
