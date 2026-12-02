package audit

import (
	"telephone.computer/core/notify" // tools may import any module
	"telephone.computer/server/authz"
)

const Name = "audit"

var _ = notify.Name + authz.Name
