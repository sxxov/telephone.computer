// Package zerolog is a stub of github.com/rs/zerolog, bridgev2's logger: enough to write an event, to build a logger
// whose context holds a field, and to fill and log an array.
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

// LogArrayMarshaler is what an event logs as an array.
type LogArrayMarshaler interface{ MarshalZerologArray(a *Array) }

func (a *Array) MarshalZerologArray(*Array) {}

func (e *Event) Strs(key string, vals []string) *Event { return e }

func (e *Event) Fields(fields any) *Event { return e }

func (e *Event) Array(key string, arr LogArrayMarshaler) *Event { return e }

func (e *Event) Int(key string, i int) *Event { return e }
