package api

type request struct{ ID string }

func (r request) Validate() error { return nil }

// ServeRoute is at the boundary: validating here is the point.
func ServeRoute(r request) error { return r.Validate() }
