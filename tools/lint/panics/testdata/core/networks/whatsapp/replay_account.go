//go:build replay

package whatsapp

// A file only the replay build compiles holds the player, which handles what a person types.
func enter(code string) {
	if code == "" {
		panic("whatsapp: no code was typed")
	}
	panic(code) // want "panics in the recorder with a value made at run time"
}
