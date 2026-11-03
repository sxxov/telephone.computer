package store

import (
	"telephone.computer/coreish"      // want `telephone.computer/coreish is in no module the layers know: a new module comes by proposal`
	"telephone.computer/lib/x"        // want `telephone.computer/lib/x is in no module the layers know: a new module comes by proposal`
	"telephone.computer/server/authz" // want `telephone.computer/core may not import telephone.computer/server: the core reaches the server through the generated client`
	"telephone.computer/shared/chatkey"
	"telephone.computer/tools/audit" // want `telephone.computer/core may not import telephone.computer/tools: tools are for development and never ship`
)

const Name = "store"

var _ = authz.Name + chatkey.Name + audit.Name + x.Name + coreish.Name
