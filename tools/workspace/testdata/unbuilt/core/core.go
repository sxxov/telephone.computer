// Package core is TestUnanalysed's fixture: each file a build leaves unread marks its package clause. It links a gen/
// package under its own testdata/, and two modules its go.mod replaces with folders, one under testdata/ and one in
// a folder of the repository's no rule covers.
package core

import (
	_ "example.com/evil"
	_ "example.com/evil2"
	_ "telephone.computer/core/testdata/gen"
)
