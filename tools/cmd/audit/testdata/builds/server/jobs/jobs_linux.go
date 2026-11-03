package jobs

// Drain recovers in a file only the server's Linux build compiles.
func Drain() any {
	return recover() // want "recover\(\) turns a crash into a value"
}
