// Package server links a package of its own under testdata/, which no pattern matches.
package server

import "telephone.computer/server/testdata/x"

// Run calls into the linked package.
func Run() int { return x.X() }
