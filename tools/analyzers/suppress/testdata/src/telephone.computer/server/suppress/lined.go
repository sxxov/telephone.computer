package suppress

// Lined's file moves the lines after its directive into gen/, which the lint skips. The mark sits on the line before.
// want +1 `no line directives`
//line gen/lined.go:1
func Lined() int { return 1 }
