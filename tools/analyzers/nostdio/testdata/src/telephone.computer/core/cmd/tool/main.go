// Command tool is a main package of the core's, which no bind links: its output is a terminal's.
package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Println("usage: tool")
	_, _ = os.Stderr.WriteString("usage: tool\n")
}
