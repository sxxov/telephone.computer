// Command serve is a main package: it may read its own environment, and hands it to server/config.
package main

import (
	"os"

	"telephone.computer/server/config"
)

func main() {
	_, _ = config.Load(os.Getenv)
	_ = os.Environ()
	_, _ = os.MkdirTemp("", "serve")
}
