// Command serve is a main package: it may read its own environment, and hands it to server/config. A client it makes
// carries a Transport as any other does.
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
	_ = &http.Client{} // want `an http.Client without a Transport`
}
