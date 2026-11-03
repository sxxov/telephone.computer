// Package server links a package of its own under testdata/, and one through a symlink, which no pattern matches.
package server

import (
	_ "telephone.computer/server/gen"

	"telephone.computer/server/testdata/x"
)

// Run calls into the linked package.
func Run() int { return x.X() }
