package uses

import named "methods"

// A method is matched by its object, so importing its package under another name gets code no further.
func Renamed(t named.T) { t.Value() } // want `selects Value`
