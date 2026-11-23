package memories

import (
	"telephone.computer/evals"                    // want `telephone.computer/server may not import telephone.computer/evals: the evals make paid model calls for development and never ship`
	"telephone.computer/shared/harness/templates" // want `only tests may import telephone.computer/shared/harness/templates: the harness decodes fixture files unchecked`
)

var _ = templates.Name + evals.Name
