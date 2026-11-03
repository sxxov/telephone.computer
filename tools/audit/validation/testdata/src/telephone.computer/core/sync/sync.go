package sync

type request struct{ ID string }

func (r request) Validate() error { return nil }

func (r request) ValidateAll() error { return nil }

func Apply(r request) error {
	if err := r.Validate(); err != nil { // want `validates outside a boundary`
		return err
	}
	check := r.ValidateAll
	_ = check() // calling a func value names no function: not counted
	return r.ValidateAll() // want `validates outside a boundary`
}
