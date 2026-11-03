package logging

import (
	"errors"
	"log/slog"
	"net"
	"net/url"
	"reflect"
	"runtime/debug"
	"time"

	"connectrpc.com/connect"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Attrs makes the only attributes the logger keeps, one method per key. No method takes a string, bytes, a request, a
// URL, a query or a header, or an interface any of them satisfies, so none can carry a request's URL, query string
// or raw content (TestNoAttrTakesARequestURLOrText holds every method to this). A string the code chooses from its own
// constants is converted to Name first, in plain sight.
type Attrs struct{}

// Attr makes the attributes the logger keeps.
var Attr Attrs

// Name is a name the code chooses from its own constants, such as a deferred row's kind: never a request's input.
type Name string

// made marks an attribute value Attr made. It is unexported, so nothing else can make one.
type made struct{ value slog.Value }

func attr(key string, value slog.Value) slog.Attr { return slog.Any(key, made{value}) }

// Err is an error, logged whole: errors are built without content. An error that wraps a *url.Error, as an HTTP
// client's do, is logged as that error's operation and cause, without its URL or anything wrapped around it.
func (Attrs) Err(err error) slog.Attr {
	var u *url.Error
	if errors.As(err, &u) {
		return attr("err", slog.StringValue(u.Op+": "+u.Err.Error()))
	}
	return attr("err", slog.StringValue(err.Error()))
}

// Procedure is the Connect procedure a call names, such as /api.v1.StateService/GetState: the route the generated
// handler declares, never the request's URL or query.
func (Attrs) Procedure(spec connect.Spec) slog.Attr {
	return attr("procedure", slog.StringValue(spec.Procedure))
}

// Code is a Connect error code.
func (Attrs) Code(code connect.Code) slog.Attr { return attr("code", slog.StringValue(code.String())) }

// Elapsed is a duration, in milliseconds.
func (Attrs) Elapsed(d time.Duration) slog.Attr { return attr("ms", slog.Int64Value(d.Milliseconds())) }

// Listen is the address the server listens on.
func (Attrs) Listen(addr net.Addr) slog.Attr { return attr("addr", slog.StringValue(addr.String())) }

// Panic is a recovered panic value's type, as reflect.TypeOf gives it: never the value. A recovered value is never
// nil, since panic(nil) recovers as *runtime.PanicNilError.
func (Attrs) Panic(t reflect.Type) slog.Attr { return attr("panic", slog.StringValue(t.String())) }

// Stack is the calling goroutine's frames, functions and lines without their arguments. Called while a panic
// unwinds, as in a deferred recovery, it includes the frames that panicked.
func (Attrs) Stack() slog.Attr { return attr("frames", slog.AnyValue(frames(debug.Stack()))) }

// Files is a count of database files.
func (Attrs) Files(n int) slog.Attr { return attr("files", slog.IntValue(n)) }

// Bytes is a count of bytes, such as files copied.
func (Attrs) Bytes(n int64) slog.Attr { return attr("bytes", slog.Int64Value(n)) }

// Erased is a count of deleted users' files erased.
func (Attrs) Erased(n int) slog.Attr { return attr("erased", slog.IntValue(n)) }

// Applied is a count of migrations applied.
func (Attrs) Applied(n int) slog.Attr { return attr("applied", slog.IntValue(n)) }

// Kind is a deferred row's kind.
func (Attrs) Kind(kind Name) slog.Attr { return attr("kind", slog.StringValue(string(kind))) }

// Set is the name of files the replica copies together, such as control.db or tenant files.
func (Attrs) Set(set Name) slog.Attr { return attr("set", slog.StringValue(string(set))) }

// Attempts is how many times deferred work has failed.
func (Attrs) Attempts(n int64) slog.Attr { return attr("attempts", slog.Int64Value(n)) }

// Provider is an identity provider, by its enum name.
func (Attrs) Provider(p apiv1.Provider) slog.Attr {
	return attr("provider", slog.StringValue(p.String()))
}

// Offered is the identity providers a server offers, by their enum names.
func (Attrs) Offered(providers []apiv1.Provider) slog.Attr {
	names := make([]string, 0, len(providers))
	for _, p := range providers {
		names = append(names, p.String())
	}
	return attr("offered", slog.AnyValue(names))
}

// Step is a step of a device's setup, by its enum name.
func (Attrs) Step(s apiv1.SetupStep) slog.Attr { return attr("step", slog.StringValue(s.String())) }

// State is where a step of a device's setup stands, by its enum name.
func (Attrs) State(s apiv1.SetupState) slog.Attr { return attr("state", slog.StringValue(s.String())) }
