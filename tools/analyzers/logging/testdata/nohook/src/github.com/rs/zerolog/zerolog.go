// Package zerolog is github.com/rs/zerolog as if Logger.Hook were renamed: New and Output are there, Hook is not.
package zerolog

import "io"

type Logger struct{ w io.Writer }

func New(w io.Writer) Logger { return Logger{w: w} }

func (l Logger) Output(w io.Writer) Logger { return Logger{w: w} }

func (l Logger) Hooks() Logger { return l }
