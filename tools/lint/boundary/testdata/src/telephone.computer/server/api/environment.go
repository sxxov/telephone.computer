package api

import "os"

// Origin reads the environment in the requests' boundary, which is not the environment's.
func Origin() string {
	return os.Getenv("ORIGIN") // want `os.Getenv reads the environment`
}
