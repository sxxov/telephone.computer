package suppress

// Blocked's file moves what follows its directive, mid-line, into gen/. The mark sits on the line before.
// want +1 `no line directives`
func Blocked() int /*line gen/blocked.go:1*/ { return 1 }
