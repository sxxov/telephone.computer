// Package store is the server's, where C code would read any Go memory, a sensitive value's included.
package store

// #include <stdint.h>
import "C" // want `imports C or unsafe, which reaches past unexported fields`

func Size() C.int32_t { return 0 }
