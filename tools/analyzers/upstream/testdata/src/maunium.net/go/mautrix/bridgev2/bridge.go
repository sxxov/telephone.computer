// Package bridgev2 is a stub of the framework's shape.
package bridgev2

import "maunium.net/go/mautrix/bridgev2/database"

type Bridge struct{ DB *database.Database }

func (br *Bridge) DangerousSetDB(db *database.Database) {}
