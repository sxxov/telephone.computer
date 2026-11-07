// Package zerolog is a stub of github.com/rs/zerolog, bridgev2's logger: enough to write an event, to build a logger
// whose context holds a field, and to fill an array.
package zerolog

type Logger struct{}

type Event struct{}

type Context struct{}

type Array struct{}

func (l *Logger) Info() *Event { return &Event{} }

func (l Logger) With() Context { return Context{} }

func (e *Event) Str(key, val string) *Event { return e }

func (e *Event) Interface(key string, i any) *Event { return e }

func (e *Event) Any(key string, i any) *Event { return e }

func (e *Event) Msg(msg string) {}

func (e *Event) Msgf(format string, v ...any) {}

func (c Context) Str(key, val string) Context { return c }

func (c Context) Logger() Logger { return Logger{} }

func Arr() *Array { return &Array{} }
