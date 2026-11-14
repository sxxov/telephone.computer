package logging

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"reflect"
	"runtime/debug"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/reflect/protoreflect"

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/traceback"
)

// Attrs makes the only attributes the logger keeps, one method per key. No method takes a string, bytes, a request, a
// URL, a query or a header, or an interface any of them satisfies, so none can carry a request's URL, query string
// or raw content (TestNoAttrTakesARequestURLOrText holds every method to this). A string the code chooses from its own
// constants is converted to Name first, in plain sight.
type Attrs struct{}

// Attr makes the attributes the logger keeps.
var Attr Attrs

// Name is a name the code chooses from its own constants, such as a deferred row's kind: never a request's input, a
// user or a sender. tools/analyzers/logging refuses a Name converted from what is no constant.
type Name string

// made marks an attribute value Attr made, under the key its method chose, and says where an error report keeps it. It
// is unexported, so nothing else can make one. The key travels with the value, since a slog.Attr's own key can be
// renamed by whoever holds it, and the logger keeps an attribute only under the key it was made with.
type made struct {
	key      string
	value    slog.Value
	reported reported
}

func attr(key string, value slog.Value, reported reported) slog.Attr {
	return slog.Any(key, made{key, value, reported})
}

// Err is an error, logged whole: errors are built without content. An error that wraps a *url.Error, as an HTTP
// client's do, is logged as that error's operation and cause, without its URL or anything wrapped around it. An error
// report never carries it: its text may name a tenant file or an identifier.
func (Attrs) Err(err error) slog.Attr {
	var u *url.Error
	if errors.As(err, &u) {
		return attr("err", slog.StringValue(u.Op+": "+u.Err.Error()), unreported)
	}
	return attr("err", slog.StringValue(err.Error()), unreported)
}

// maxErrClasses bounds the errors ErrClass names, since an error can wrap itself.
const maxErrClasses = 16

// ErrClass is an error's class: its type, then each error it wraps, through Unwrap() error or Unwrap() []error, depth
// first, as reflect.TypeOf names them, up to maxErrClasses. It never calls Error or Format, nor gives an error to fmt:
// the core's errors wrap its networks', whose text can name a person, as whatsmeow's JIDs do. Under core/ it is the
// only attribute of an error.
func (Attrs) ErrClass(err error) slog.Attr {
	var classes []string
	next := []error{err}
	for len(next) > 0 && len(classes) < maxErrClasses {
		e := next[len(next)-1]
		next = next[:len(next)-1]
		if e == nil {
			continue
		}
		classes = append(classes, reflect.TypeOf(e).String())
		switch wrapper := e.(type) {
		case interface{ Unwrap() error }:
			next = append(next, wrapper.Unwrap())
		case interface{ Unwrap() []error }:
			wrapped := wrapper.Unwrap()
			for i := len(wrapped) - 1; i >= 0; i-- {
				next = append(next, wrapped[i])
			}
		}
	}
	return attr("err_class", slog.AnyValue(classes), unreported)
}

// Procedure is the Connect procedure a call names, such as /api.v1.StateService/GetState: the route the generated
// handler declares, never the request's URL or query. An error report names its transaction by it.
func (Attrs) Procedure(spec connect.Spec) slog.Attr {
	return attr("procedure", slog.StringValue(spec.Procedure), asTransaction)
}

// Route is a plain route's pattern, such as POST /push/{secret}: the route the code serves, never the request's path,
// which may carry a secret. An error report names its transaction by it, as by a call's procedure.
func (Attrs) Route(pattern Name) slog.Attr {
	return attr("route", slog.StringValue(string(pattern)), asTransaction)
}

// Status is the HTTP status a plain route answered.
func (Attrs) Status(code int) slog.Attr { return attr("status", slog.IntValue(code), asExtra) }

// Code is a Connect error code.
func (Attrs) Code(code connect.Code) slog.Attr {
	return attr("code", slog.StringValue(code.String()), asTag)
}

// Elapsed is a duration, in milliseconds.
func (Attrs) Elapsed(d time.Duration) slog.Attr {
	return attr("ms", slog.Int64Value(d.Milliseconds()), asExtra)
}

// Listen is the address the server listens on.
func (Attrs) Listen(addr net.Addr) slog.Attr {
	return attr("addr", slog.StringValue(addr.String()), unreported)
}

// Panic is a recovered panic value's type, as reflect.TypeOf gives it: never the value. A recovered value is never
// nil, since panic(nil) recovers as *runtime.PanicNilError.
func (Attrs) Panic(t reflect.Type) slog.Attr { return exception(t.String()) }

// exception is the attribute of a panic's type, which an error report names its exception by: Panic's, or Crash's
// CrashType.
func exception(name string) slog.Attr { return attr("panic", slog.StringValue(name), asException) }

// Stack is the calling goroutine's frames, functions and lines without their arguments. Called while a panic
// unwinds, as in a deferred recovery, it includes the frames that panicked.
func (Attrs) Stack() slog.Attr { return frames(debug.Stack()) }

// frames is the attribute of the frames of a traceback as Go prints it (traceback.Frames): Stack's, a panic net/http
// recovered (HTTPErrors), or a crash's (Crash).
func frames(printed []byte) slog.Attr {
	return attr("frames", slog.AnyValue(traceback.Frames(printed)), asFrames)
}

// Files is a count of database files.
func (Attrs) Files(n int) slog.Attr { return attr("files", slog.IntValue(n), unreported) }

// Bytes is a count of bytes, such as files copied.
func (Attrs) Bytes(n int64) slog.Attr { return attr("bytes", slog.Int64Value(n), unreported) }

// Erased is a count of deleted users' files erased.
func (Attrs) Erased(n int) slog.Attr { return attr("erased", slog.IntValue(n), unreported) }

// Applied is a count of migrations applied.
func (Attrs) Applied(n int) slog.Attr { return attr("applied", slog.IntValue(n), unreported) }

// Ended is a count of grants with no end that were ended.
func (Attrs) Ended(n int) slog.Attr { return attr("ended", slog.IntValue(n), unreported) }

// Kind is a deferred row's kind (server.v1's DeferredKind, which shared/ cannot import), by its enum name as its
// generated String gives it.
func (Attrs) Kind(kind interface {
	protoreflect.Enum
	fmt.Stringer
}) slog.Attr {
	return attr("kind", slog.StringValue(kind.String()), asTag)
}

// Set is the name of files the replica copies together, such as control.db or tenant files.
func (Attrs) Set(set Name) slog.Attr { return attr("set", slog.StringValue(string(set)), asTag) }

// Attempts is how many times deferred work has failed.
func (Attrs) Attempts(n int64) slog.Attr { return attr("attempts", slog.Int64Value(n), asExtra) }

// Provider is an identity provider, by its enum name.
func (Attrs) Provider(p apiv1.Provider) slog.Attr {
	return attr("provider", slog.StringValue(p.String()), asTag)
}

// Offered is the identity providers a server offers, by their enum names: a list, which no report's tag or number
// holds.
func (Attrs) Offered(providers []apiv1.Provider) slog.Attr {
	names := make([]string, 0, len(providers))
	for _, p := range providers {
		names = append(names, p.String())
	}
	return attr("offered", slog.AnyValue(names), unreported)
}

// Store is an app store, by its enum name.
func (Attrs) Store(s apiv1.Store) slog.Attr {
	return attr("store", slog.StringValue(s.String()), asTag)
}

// Step is a step of a device's setup, by its enum name.
func (Attrs) Step(s apiv1.SetupStep) slog.Attr {
	return attr("step", slog.StringValue(s.String()), asTag)
}

// State is where a step of a device's setup stands, by its enum name.
func (Attrs) State(s apiv1.SetupState) slog.Attr {
	return attr("state", slog.StringValue(s.String()), asTag)
}

// Age is how old something is, such as the replica's lag or the deferred queue's oldest work, in whole seconds.
func (Attrs) Age(d time.Duration) slog.Attr {
	return attr("age_s", slog.Int64Value(int64(d/time.Second)), asExtra)
}

// Percent is a share, such as of the data volume in use, in whole percent.
func (Attrs) Percent(n int) slog.Attr { return attr("percent", slog.IntValue(n), asExtra) }
