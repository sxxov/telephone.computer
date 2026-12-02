// Package zerolog declares what of github.com/rs/zerolog the cases use: New and Output, which give a logger a writer;
// Hook, which hands a hook each event's level and message; and Nop and Level, which do neither.
package zerolog

import "io"

type Logger struct{ w io.Writer }

type Level int8

type Event struct{}

type Hook interface {
	Run(e *Event, level Level, message string)
}

func New(w io.Writer) Logger { return Logger{w: w} }

func Nop() Logger { return Logger{} }

func (l Logger) Output(w io.Writer) Logger { return Logger{w: w} }

func (l Logger) Hook(hooks ...Hook) Logger { return l }

func (l Logger) Level(lvl Level) Logger { return l }
