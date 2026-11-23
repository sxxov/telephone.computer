// Package replay stands in for core/replay: every panic in it is held.
package replay

import (
	"errors"
	"fmt"
)

const noField = "replay: a rule names a field its message does not have"

// Line stands in for a recorded value.
type Line struct{ Text string }

func Constants() {
	panic("replay: a constant")
	panic(noField)
	panic("replay: " + noField)
}

// code is a constant type whose Error method reads run-time state: the crash output would print what it returns.
type code string

func (c code) Error() string { return string(c) + last.Text }

// last stands in for the line being recorded.
var last Line

const noKey code = "replay: no key"

// text is another name for string, so its constants are of a basic type.
type text = string

const noLine text = "replay: no line"

func NamedConstants() {
	panic(noKey) // want "panics in the recorder with a constant of type code, which the crash output prints through its methods"
	panic(noLine)
}

func MadeAtRunTime(line Line, err error) {
	panic("replay: " + line.Text)       // want "panics in the recorder with a value made at run time"
	panic(fmt.Sprintf("%v", line))      // want "panics in the recorder with a value made at run time"
	panic(err)                          // want "panics in the recorder with a value made at run time"
	panic(errors.New("replay: no key")) // want "panics in the recorder with a value made at run time"
}
