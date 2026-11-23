// Package authz is the door, which reads the tables.
package authz

const role = "SELECT role FROM space_members WHERE user_id = ?"
