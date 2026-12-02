// Package text is the shared module's, whose code the core runs too.
package text

import (
	"fmt"
	"os"
)

func Show(s string) {
	fmt.Println(s)                  // want `^fmt\.Println writes to standard output or error`
	_, _ = os.Stderr.WriteString(s) // want `^os\.Stderr writes`
}
