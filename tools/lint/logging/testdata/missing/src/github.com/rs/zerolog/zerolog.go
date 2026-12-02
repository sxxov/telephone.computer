// Package zerolog is github.com/rs/zerolog as if New and Logger.Hook were renamed: Output is there, they are not.
package zerolog

import "io"

type Logger struct{ w io.Writer }

func Make(w io.Writer) Logger { return Logger{w: w} }

func (l Logger) Output(w io.Writer) Logger { return Logger{w: w} }

func (l Logger) Hooks() Logger { return l }
