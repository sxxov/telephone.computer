package identity

import "telephone.computer/shared/database"

// TokenBytes is the size of a session token and of a push endpoint's secret.
const TokenBytes = tokenBytes

// Control is the control.db the Service writes, which the tests' calls pass the session gate over, as the server's do.
func (s *Service) Control() *database.File { return s.control }
