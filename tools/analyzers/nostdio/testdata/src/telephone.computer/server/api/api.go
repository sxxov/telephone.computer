// Package api is the server's, which the core never runs: its standard error is the server's monitor's to read.
package api

import (
	"fmt"
	"os"
)

func Show(s string) {
	fmt.Println(s)
	_, _ = os.Stderr.WriteString(s)
}
