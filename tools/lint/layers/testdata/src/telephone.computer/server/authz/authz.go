package authz

import (
	"telephone.computer/core/notify" // want `telephone.computer/server may not import telephone.computer/core: the core runs on the phone`
	"telephone.computer/shared/canon"
)

const Name = "authz"

var _ = notify.Name + canon.Name
