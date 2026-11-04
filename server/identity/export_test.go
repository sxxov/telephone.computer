package identity

import "telephone.computer/server/store"

// Control is the control.db the Service writes, which the tests' calls pass the session gate over, as the server's do.
func (s *Service) Control() *store.File { return s.control }
