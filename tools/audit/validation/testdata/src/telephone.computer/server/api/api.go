package api

type request struct{ ID string }

func (r request) Validate() error { return nil }

// Handle is at the boundary: validating here is the point.
func Handle(r request) error { return r.Validate() }
