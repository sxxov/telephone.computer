// Package jobs recovers in a file every build compiles, counted once, and in a file only the server's Linux build
// compiles.
package jobs

// Run recovers in the host's build and the server's.
func Run() any {
	return recover() // want "recover\(\) turns a crash into a value"
}
