// Package media is the core's, where C takes a proposal that names the package in scope.Cgo.
package media

import "C" // want `imports C, which the core takes only by proposal`

func Size() C.int { return 0 }
