package evals

import (
	"telephone.computer/core/notify"  // want `telephone.computer/evals may not import telephone.computer/core: the core runs on the phone`
	"telephone.computer/server/authz" // the evals run the server's model calls
	"telephone.computer/shared/canon"
)

const Name = "evals"

var _ = notify.Name + authz.Name + canon.Name
