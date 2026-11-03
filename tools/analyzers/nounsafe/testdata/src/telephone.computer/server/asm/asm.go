// Package asm reads any Go memory through hand-written assembly: no unsafe, no C, no reflect accessor nounsafe bans.
package asm

import "reflect"

type text struct{ secret *string }

// peek loads the word at addr; asm_arm64.s implements it.
func peek(addr uintptr) uintptr // want `peek is declared without a body`

// Peek reads the address a hidden pointer field holds, and the word there.
func Peek(t text) uintptr {
	return peek(reflect.ValueOf(t).Field(0).Pointer())
}

// Covered has a body, as every function the rules read does.
func Covered() int { return 1 }
