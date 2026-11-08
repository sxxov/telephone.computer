// Package kinds is hand-written: the types a generator's override may name.
package kinds

import "telephone.computer/server/logging"

// Kind is a Name by another name.
type Kind = logging.Name

// Labeled holds a Name a decoder fills.
type Labeled struct{ Label logging.Name }

// Plain holds no Name.
type Plain struct{ Label string }
