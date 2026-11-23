package kept

// A kept name is kept only in the file it is pinned to.
func portalOf(id string) string { return id } // want `portalOf is a bare xOf`

type ghost struct{}

func (ghost) title() string { return "" } // want `title does not begin with a verb`
