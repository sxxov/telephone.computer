package suppress

// #include <stdlib.h>
import "C"

// Away's file imports C, and its own directive moves what follows into gen/. The mark sits on the line before.
// want +1 `no line directives`
//line gen/cgolined.go:1
func Away() C.size_t { return 0 }
