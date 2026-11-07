// Command serve is a main package: it may read its own environment, and hands it to server/config; and it may leave a
// client's Transport to the callee it hands the client to.
package main

import (
	"net/http"
	"os"

	"telephone.computer/server/config"
)

func main() {
	_, _ = config.Load(os.Getenv)
	_ = os.Environ()
	_, _ = os.MkdirTemp("", "serve")
	_ = &http.Client{}
}
