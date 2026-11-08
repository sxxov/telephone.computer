// Package exzerolog is a stub of go.mau.fi/util/exzerolog, mautrix's zerolog helpers: enough to add a string to an
// array that an event then logs, or make one of strings.
package exzerolog

import "github.com/rs/zerolog"

func AddStr[T ~string](arr *zerolog.Array, str T) {}

func ArrayOfStrs[T ~string](slice []T) *zerolog.Array { return zerolog.Arr() }
