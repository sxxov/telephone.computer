package spaces

import "database/sql"

// space_members in a comment is no SQL.
const members = "SELECT user_id FROM space_members WHERE space_id = ?" // want `SQL naming space_members, which only server/authz reads`

func Read(tx *sql.Tx, table string) {
	_, _ = tx.Query(members)                               // a constant is judged where it is declared, not at each use
	_, _ = tx.Query("SELECT 1 FROM space_assignments")     // want `SQL naming space_assignments`
	_, _ = tx.Query("SELECT 1 FROM space_" + "members")    // want `SQL naming space_members`
	_, _ = tx.Exec("DELETE FROM SPACE_ASSIGNMENTS")        // want `SQL naming SPACE_ASSIGNMENTS`
	_, _ = tx.Query(`SELECT 1 FROM "space_members"`)       // want `SQL naming space_members`
	_, _ = tx.Query("SELECT 1 FROM " + table)              // a table chosen at run time is no constant
	_, _ = tx.Query("SELECT space_membership FROM spaces") // another name
}
