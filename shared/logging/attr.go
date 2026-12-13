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
	"telephone.computer/shared/logging/traceback"
)

// Attrs makes the only attributes the logger keeps, one method per key. No method takes a string, bytes, a request, a
// URL, a query or a header, or an interface any of them satisfies, so none can carry a request's URL, query
// string or raw content (TestNoAttrTakesARequestURLOrText holds every method to this). A string the code chooses from
// its own constants is converted to Name first, in plain sight.
type Attrs struct{}

// Attr makes the attributes the logger keeps.
var Attr Attrs

// madeAttr marks an attribute value Attr made, under the key its method chose, and says where an error report keeps
// it. It is unexported, so nothing else can make one. The key travels with the value, since a slog.Attr's own key can
// be renamed by whoever holds it, and the logger keeps an attribute only under the key it was made with.
type madeAttr struct {
	key      string
	value    slog.Value
	reported reportPlace
}

func buildAttr(key string, value slog.Value, reported reportPlace) slog.Attr {
	return slog.Any(key, madeAttr{key, value, reported})
}

// LogErr logs an error whole: errors are built without content. An error that wraps a *url.Error, as an HTTP
// client's do, is logged as that error's operation and cause, without its URL or anything wrapped around it. An
// error report never carries it: its text may name a tenant file or an identifier.
func (Attrs) LogErr(err error) slog.Attr {
	var u *url.Error
	if errors.As(err, &u) {
		return buildAttr("err", slog.StringValue(u.Op+": "+u.Err.Error()), unreported)
	}
	return buildAttr("err", slog.StringValue(err.Error()), unreported)
}

// maxErrClasses bounds the errors LogErrClass names, since an error can wrap itself.
const maxErrClasses = 16

// LogErrClass logs an error's class: its type, then each error it wraps, through Unwrap() error or Unwrap() []error,
// depth first, as reflect.TypeOf names them, up to maxErrClasses. It never calls Error or Format, nor gives an error to
// fmt: the core's errors wrap its networks', whose text can name a person, as whatsmeow's JIDs do. Under core/ it is
// the only attribute of an error.
func (Attrs) LogErrClass(err error) slog.Attr {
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
	return buildAttr("err_class", slog.AnyValue(classes), unreported)
}

// LogProcedure logs the Connect procedure a call names, such as /api.v1.StateService/GetState: the route the
// generated handler declares, never the request's URL or query. An error report names its transaction by it.
func (Attrs) LogProcedure(spec connect.Spec) slog.Attr {
	return buildAttr("procedure", slog.StringValue(spec.Procedure), asTransaction)
}

// LogRoute logs a plain route's pattern, such as POST /push/{secret}: the route the code serves, never the request's
// path, which may carry a secret. An error report names its transaction by it, as by a call's procedure.
func (Attrs) LogRoute(pattern Name) slog.Attr {
	return buildAttr("route", slog.StringValue(string(pattern)), asTransaction)
}

// LogStatus logs the HTTP status a plain route answered.
func (Attrs) LogStatus(code int) slog.Attr { return buildAttr("status", slog.IntValue(code), asExtra) }

// LogCode logs a Connect error code.
func (Attrs) LogCode(code connect.Code) slog.Attr {
	return buildAttr("code", slog.StringValue(code.String()), asTag)
}

// LogElapsed logs a duration, in milliseconds.
func (Attrs) LogElapsed(d time.Duration) slog.Attr {
	return buildAttr("ms", slog.Int64Value(d.Milliseconds()), asExtra)
}

// LogListen logs the address the server listens on.
func (Attrs) LogListen(addr net.Addr) slog.Attr {
	return buildAttr("addr", slog.StringValue(addr.String()), unreported)
}

// LogPanic logs a recovered panic value's type, as reflect.TypeOf gives it: never the value. A recovered value is
// never nil, since panic(nil) recovers as *runtime.PanicNilError.
func (Attrs) LogPanic(t reflect.Type) slog.Attr { return buildExceptionAttr(t.String()) }

// buildExceptionAttr is the attribute of a panic's type, which an error report names its exception by:
// LogPanic's, or Crash's CrashType.
func buildExceptionAttr(name string) slog.Attr {
	return buildAttr("panic", slog.StringValue(name), asException)
}

// LogStack logs the calling goroutine's frames, functions and lines without their arguments. Called while a panic
// unwinds, as in a deferred recovery, it includes the frames that panicked.
func (Attrs) LogStack() slog.Attr { return buildFramesAttr(debug.Stack()) }

// buildFramesAttr is the attribute of the frames of a traceback as Go prints it (traceback.ParseFrames): LogStack's, a
// panic net/http recovered (WrapHTTPErrors), or a crash's (Crash).
func buildFramesAttr(printed []byte) slog.Attr {
	return buildAttr("frames", slog.AnyValue(traceback.ParseFrames(printed)), asFrames)
}

// LogFiles logs a count of database files.
func (Attrs) LogFiles(n int) slog.Attr { return buildAttr("files", slog.IntValue(n), unreported) }

// LogBytes logs a count of bytes, such as files copied.
func (Attrs) LogBytes(n int64) slog.Attr { return buildAttr("bytes", slog.Int64Value(n), unreported) }

// LogErased logs a count of deleted users' files erased.
func (Attrs) LogErased(n int) slog.Attr { return buildAttr("erased", slog.IntValue(n), unreported) }

// LogApplied logs a count of migrations applied.
func (Attrs) LogApplied(n int) slog.Attr { return buildAttr("applied", slog.IntValue(n), unreported) }

// LogEnded logs a count of grants with no end that were ended.
func (Attrs) LogEnded(n int) slog.Attr { return buildAttr("ended", slog.IntValue(n), unreported) }

// LogCleared logs a count of in-flight marks cleared, such as the suggestion cache's invalidations a boot finished.
func (Attrs) LogCleared(n int64) slog.Attr {
	return buildAttr("cleared", slog.Int64Value(n), unreported)
}

// LogKind logs a deferred row's kind (server.v1's DeferredKind, which shared/ cannot import), by its enum name as
// its generated String gives it.
func (Attrs) LogKind(kind interface {
	protoreflect.Enum
	fmt.Stringer
}) slog.Attr {
	return buildAttr("kind", slog.StringValue(kind.String()), asTag)
}

// LogSet logs the name of files the replica copies together, such as control.db or tenant files.
func (Attrs) LogSet(set Name) slog.Attr {
	return buildAttr("set", slog.StringValue(string(set)), asTag)
}

// LogAttempts logs how many times deferred work has failed.
func (Attrs) LogAttempts(n int64) slog.Attr {
	return buildAttr("attempts", slog.Int64Value(n), asExtra)
}

// LogProvider logs an identity provider, by its enum name.
func (Attrs) LogProvider(p apiv1.Provider) slog.Attr {
	return buildAttr("provider", slog.StringValue(p.String()), asTag)
}

// LogOffered logs the identity providers a server offers, by their enum names: a list, which no report's tag or
// number holds.
func (Attrs) LogOffered(providers []apiv1.Provider) slog.Attr {
	names := make([]string, 0, len(providers))
	for _, p := range providers {
		names = append(names, p.String())
	}
	return buildAttr("offered", slog.AnyValue(names), unreported)
}

// LogStore logs an app store, by its enum name.
func (Attrs) LogStore(s apiv1.Store) slog.Attr {
	return buildAttr("store", slog.StringValue(s.String()), asTag)
}

// LogStep logs a step of a device's setup, by its enum name.
func (Attrs) LogStep(s apiv1.SetupStep) slog.Attr {
	return buildAttr("step", slog.StringValue(s.String()), asTag)
}

// LogState logs where a step of a device's setup stands, by its enum name.
func (Attrs) LogState(s apiv1.SetupState) slog.Attr {
	return buildAttr("state", slog.StringValue(s.String()), asTag)
}

// LogAge logs how old something is, such as the replica's lag or the deferred queue's oldest work, in whole seconds.
func (Attrs) LogAge(d time.Duration) slog.Attr {
	return buildAttr("age_s", slog.Int64Value(int64(d/time.Second)), asExtra)
}

// LogPercent logs a share, such as of the data volume in use, in whole percent.
func (Attrs) LogPercent(n int) slog.Attr { return buildAttr("percent", slog.IntValue(n), asExtra) }

// LogSQLiteCode logs a SQLite result code, which says why a statement failed without the text its error carries.
func (Attrs) LogSQLiteCode(code int) slog.Attr {
	return buildAttr("sqlite_code", slog.IntValue(code), asExtra)
}
