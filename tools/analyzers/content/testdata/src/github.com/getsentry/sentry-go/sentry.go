// Package sentry is a stub of github.com/getsentry/sentry-go: enough to attach a value to an event.
package sentry

type Scope struct{}

func (s *Scope) SetExtra(key string, value interface{}) {}

func ConfigureScope(f func(scope *Scope)) {}

func CaptureMessage(message string) {}
