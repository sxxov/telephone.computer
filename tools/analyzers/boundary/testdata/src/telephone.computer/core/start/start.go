// Package start is the core's: Start's config carries everything, and the core has no environment.
package start

import env "os"

func Start() string {
	return env.Getenv("HOME") // want `os.Getenv reads the environment`
}
