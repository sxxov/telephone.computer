package limits

import (
	"telephone.computer/core/store"   // want `telephone.computer/shared may not import telephone.computer/core: the core runs on the phone`
	"telephone.computer/server/authz" // want `telephone.computer/shared may not import telephone.computer/server`
	"telephone.computer/shared/canon"
)

var _ = store.Name + authz.Name + canon.Name
