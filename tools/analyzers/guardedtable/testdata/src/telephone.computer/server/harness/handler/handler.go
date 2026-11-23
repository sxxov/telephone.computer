package handler

import "database/sql"

// Member writes a fixture's membership: test support, like a test, decides nothing that ships.
func Member(tx *sql.Tx, space, user string) error {
	_, err := tx.Exec("INSERT INTO space_members (space_id, user_id) VALUES (?, ?)", space, user)
	return err
}
