// Package zerolog is a stub of github.com/rs/zerolog, bridgev2's logger: enough to write an event.
package zerolog

type Logger struct{}

type Event struct{}

func (l *Logger) Info() *Event { return &Event{} }

func (e *Event) Str(key, val string) *Event { return e }

func (e *Event) Interface(key string, i any) *Event { return e }

func (e *Event) Msg(msg string) {}
