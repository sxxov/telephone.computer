// Package server links a package of its own under testdata/, and two through symlinks, one to a folder outside the
// repository, which no pattern matches.
package server

import (
	_ "telephone.computer/server/gen"
	_ "telephone.computer/server/out"

	"telephone.computer/server/testdata/x"
)

// Run calls into the linked package.
func Run() int { return x.X() }
