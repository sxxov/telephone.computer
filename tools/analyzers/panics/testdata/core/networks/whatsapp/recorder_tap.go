//go:build recorder

package whatsapp

// A tap only the recorder build compiles is the recorder too.
func observe(event any) {
	if event == nil {
		panic("whatsapp: the tap observed nothing")
	}
	panic(event) // want "panics in the recorder with a value made at run time"
}
