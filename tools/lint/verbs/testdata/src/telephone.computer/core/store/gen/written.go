package gen

// A file under gen/ without the generated header is checked.
func funding() int { return 0 } // want `funding does not begin with a verb`
