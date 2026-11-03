package start

import . "syscall" // want "staticcheck: ST1001: should not use dot imports"

// Nor does importing it into the file's scope.
func Dot() {
	_ = Exec("true", nil, nil) // want "forbidigo: .*product code starts no process"
}
