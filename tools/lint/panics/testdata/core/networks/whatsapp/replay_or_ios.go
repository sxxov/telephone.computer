//go:build replay || ios

package whatsapp

// A build with neither the recorder nor the replay tag, but ios, compiles this file, so it is not the recorder's.
func dial(err error) {
	panic(err)
}
