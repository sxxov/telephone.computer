package logging

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"runtime/debug"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/traceback"
)

// The tests that log run in a bubble: logging is synchronous, so a line the log never gets fails logtest.Clean at
// once.

// lines returns each JSON line of out as a map, failing on one that is not JSON.
func lines(out string) ([]map[string]json.RawMessage, error) {
	var records []map[string]json.RawMessage
	for line := range strings.Lines(strings.TrimSpace(out)) {
		var record map[string]json.RawMessage
		if err := json.Unmarshal([]byte(line), &record); err != nil {
			return nil, fmt.Errorf("%w: %s", err, line)
		}
		records = append(records, record)
	}
	return records, nil
}

func TestASensitiveValueLogsAsRedacted(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		out := logtest.New(t)
		logger := New(out)
		text := sensitive.NewText(logtest.Sentinel)
		logger.Error("wrapped", Attr.Err(fmt.Errorf("upstream answered %v", text)))
		logger.Error("struct", Attr.Err(fmt.Errorf("upstream answered %+v", struct{ Body sensitive.Text }{text})))
		logger.Error("media", Attr.Err(fmt.Errorf("upload %v", sensitive.NewMedia([]byte(logtest.Sentinel)))))
		logger.Error("bare", slog.Any("err", text)) // not made by Attr: dropped whatever it holds

		logtest.Clean(t, out, `"msg":"bare"`)
		records, err := lines(out.String())
		if err != nil {
			t.Fatal(err)
		}
		var errs []string
		for _, r := range records {
			errs = append(errs, string(r["err"]))
		}
		want := []string{`"upstream answered [redacted]"`, `"upstream answered {Body:[redacted]}"`, `"upload [redacted]"`, ``}
		if !slices.Equal(errs, want) {
			t.Fatalf("err values %q, want %q", errs, want)
		}
	})
}

// Every attribute that Attr did not make is dropped, whatever its key: the "procedure" and "err" keys Attr uses
// included, so no request URL or query string reaches a log under them either.
func TestOnlyAttributesAttrMadeAreKept(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/push/"+logtest.Sentinel+"?q="+logtest.Sentinel, nil)
		out := logtest.New(t)
		logger := New(out)
		logger.Info("request", "procedure", req.URL.Path, "err", req.URL.RawQuery, slog.Any("url", req.URL))
		logger.Info("whole", slog.Any("err", req), "headers", req.Header)
		logger.Info("as a key", logtest.Sentinel, 1)           // a value passed where a key goes
		odd := []any{Attr.Files(2), logtest.Sentinel}          // vet refuses this written out; slog keys the lone value
		logger.Info("odd", odd...)                             // !BADKEY
		logger.Info("group", slog.Group("err", Attr.Files(1))) // Attr makes no groups
		logger.WithGroup("g").Info("under a group", Attr.Files(1))
		logger.With("text", logtest.Sentinel, Attr.Applied(3)).Info("with", Attr.Files(4))
		logger.Info("forged", slog.Any("err", made{key: "err", value: slog.StringValue("ok")}),
			slog.String("err", logtest.Sentinel))
		renamed := Attr.Files(5)
		renamed.Key = logtest.Sentinel // a value passed where a key goes, onto an attribute Attr made
		logger.Info("renamed", renamed)
		logger.With(renamed).Info("renamed with")

		logtest.Clean(t, out,
			`"msg":"request","dropped":3}`,
			`"msg":"whole","dropped":2}`,
			`"msg":"as a key","dropped":1}`,
			`"msg":"odd","files":2,"dropped":1}`,
			`"msg":"group","dropped":1}`,
			`"msg":"under a group","dropped":1}`,
			`"applied":3,"files":4}`,
			`"msg":"forged","err":"ok","dropped":1}`, // made is unexported: only this package's test can forge one
			`"msg":"renamed","dropped":1}`,
			`"msg":"renamed with"}`)
	})
}

// Other code logs with text of its own, through the log package or log/slog's default logger. After SetDefault each
// such line keeps its level and loses its text and attributes. It sets the process's defaults, so it runs alone.
func TestOtherCodesLinesKeepNoText(t *testing.T) {
	previous := slog.Default()
	t.Cleanup(func() {
		slog.SetDefault(previous)
		log.SetOutput(os.Stderr)
		log.SetFlags(log.LstdFlags)
	})
	synctest.Test(t, func(t *testing.T) {
		out := logtest.New(t)
		SetDefault(New(out))
		log.Printf("dependency failed: %s", logtest.Sentinel)
		log.Print(logtest.Sentinel)
		slog.Info(logtest.Sentinel, "k", logtest.Sentinel)
		slog.Default().With("k", logtest.Sentinel).WithGroup(logtest.Sentinel).Warn(logtest.Sentinel, logtest.Sentinel, 1)

		logtest.Clean(t, out, logtest.Line(slog.LevelWarn, otherMessage))
		records, err := lines(out.String())
		if err != nil {
			t.Fatal(err)
		}
		var levels []string
		for _, r := range records {
			if string(r["msg"]) != `"`+otherMessage+`"` {
				t.Errorf("a line kept a message of its own: %s", r["msg"])
			}
			levels = append(levels, string(r["level"]))
		}
		if want := []string{`"INFO"`, `"INFO"`, `"INFO"`, `"WARN"`}; !slices.Equal(levels, want) {
			t.Errorf("levels %q, want %q", levels, want)
		}
	})
}

// reports keeps the reports a logger hands it.
type reports struct{ got []Report }

func (r *reports) Report(rep Report) { r.got = append(r.got, rep) }

// A line at Error or above reaches the reporter reduced to what an error report may carry (NF-12): the message, the
// procedure as its transaction, names as tags, numbers as extra, a panic's type and frames, attributes With added
// included. An error's text, an address, a count and anything Attr did not make never do; a line below Error is not
// reported at all.
func TestAnErrorLineIsReportedWithoutItsErrorText(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var r reports
		out := logtest.New(t)
		logger := NewReporting(out, &r).With(Attr.Kind(apiv1.PushGateway_PUSH_GATEWAY_FCM),
			slog.String("user", logtest.Sentinel))
		spec := connect.Spec{Procedure: "/api.v1.StateService/GetState"}
		const file = "tenants/5f0c9a3e.db" // an error's text the log keeps, which may name a user
		renamed := Attr.Kind(apiv1.Platform_PLATFORM_IOS)
		renamed.Key = logtest.Sentinel // a value passed where a key goes, onto a tag Attr made
		logger.Warn("deferred work failed", Attr.Err(errors.New("resend is down")))
		logger.Error("call failed", Attr.Procedure(spec), Attr.Code(connect.CodeInternal), Attr.Elapsed(1500*time.Millisecond),
			Attr.Files(5000), Attr.Err(errors.New(file)), "id", logtest.Sentinel, renamed)
		logger.Error(Panicked, Attr.Procedure(spec), Attr.Panic(reflect.TypeFor[*url.Error]()), Attr.Stack())
		logtest.Clean(t, out, `"msg":"`+Panicked+`"`)

		if len(r.got) != 2 {
			t.Fatalf("%d reports, want one per Error line", len(r.got))
		}
		failed, panicked, fcm := r.got[0], r.got[1], apiv1.PushGateway_PUSH_GATEWAY_FCM.String()
		if failed.Message() != "call failed" || failed.Transaction() != spec.Procedure ||
			!maps.Equal(failed.Tags(), map[string]string{"kind": fcm, "code": "internal"}) ||
			!maps.Equal(failed.Extra(), map[string]int64{"ms": 1500}) || failed.Exception() != "" ||
			len(failed.Frames()) != 0 || !failed.Time().Equal(time.Now()) {
			t.Errorf("the failed call reported %+v", failed)
		}
		if panicked.Exception() != "*url.Error" || len(panicked.Frames()) == 0 ||
			!strings.HasPrefix(panicked.Frames()[0].Function, "runtime/debug.Stack") {
			t.Errorf("the panic reported %q with frames %v", panicked.Exception(), panicked.Frames())
		}
		for _, rep := range r.got {
			if form, holds := logtest.Holds(fmt.Sprintf("%+v", rep)); holds || strings.Contains(fmt.Sprintf("%+v", rep), file) {
				t.Errorf("a report holds the sentinel (%s) or the error's text: %+v", form, rep)
			}
		}
	})
}

// An HTTP client's error quotes the URL it called, query included; Attr.Err keeps only the operation and the cause.
func TestAnErrorKeepsNoURL(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		called := &url.Error{Op: "Get", URL: "https://api.example/v1/" + logtest.Sentinel + "?key=" + logtest.Sentinel,
			Err: errors.New("connection refused")}
		out := logtest.New(t)
		New(out).Error("upstream failed", Attr.Err(fmt.Errorf("ask %s: %w", logtest.Sentinel, called)))
		logtest.Clean(t, out, `"msg":"upstream failed","err":"Get: connection refused"}`)
	})
}

// selfWrapping is an error that wraps itself, as nothing stops an error doing.
type selfWrapping struct{}

func (e *selfWrapping) Error() string { return logtest.Sentinel }

func (e *selfWrapping) Unwrap() error { return e }

// An error's class is its type and each wrapped error's, through either Unwrap, depth first, as reflect names them:
// never an error's text, or anything its Error or Format makes. An error that wraps itself is named maxErrClasses
// times.
func TestAnErrorsClassIsItsWrappedTypesAlone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		leaf := errors.New(logtest.Sentinel)
		called := &url.Error{Op: logtest.Sentinel, URL: logtest.Sentinel, Err: leaf}
		joined := errors.Join(fmt.Errorf("one %s: %w", logtest.Sentinel, leaf), called)
		out := logtest.New(t)
		logger := New(out)
		logger.Error("joined", Attr.ErrClass(fmt.Errorf("at %s: %w", logtest.Sentinel, joined)))
		logger.Error("itself", Attr.ErrClass(&selfWrapping{}))
		logtest.Clean(t, out, `"msg":"joined","err_class":["*fmt.wrapError","*errors.joinError","*fmt.wrapError",`+
			`"*errors.errorString","*url.Error","*errors.errorString"]}`,
			`"msg":"itself","err_class":[`+strings.Repeat(`"*logging.selfWrapping",`, maxErrClasses-1)+
				`"*logging.selfWrapping"]}`)
	})
}

// forbidden are the types no Attr method may take: text, and the request parts that hold its URL, path or query.
var forbidden = []reflect.Type{
	reflect.TypeFor[string](), reflect.TypeFor[[]byte](), reflect.TypeFor[*http.Request](),
	reflect.TypeFor[http.Request](), reflect.TypeFor[*url.URL](), reflect.TypeFor[url.URL](),
	reflect.TypeFor[url.Values](), reflect.TypeFor[http.Header](),
}

// takesText returns each method of attrs, as "Method param", that takes a forbidden type or an interface one of
// them satisfies.
func takesText(attrs reflect.Type) []string {
	var found []string
	for m := range attrs.Methods() {
		for p := range m.Type.Ins() {
			for _, f := range forbidden {
				if p == f || p.Kind() == reflect.Interface && f.Implements(p) {
					found = append(found, m.Name+" "+p.String())
					break
				}
			}
		}
	}
	return found
}

// badAttrs is what the check refuses: one method per way to take a URL or text.
type badAttrs struct{}

func (badAttrs) URL(*url.URL) slog.Attr          { return slog.Attr{} }
func (badAttrs) Path(string) slog.Attr           { return slog.Attr{} }
func (badAttrs) Request(*http.Request) slog.Attr { return slog.Attr{} }
func (badAttrs) Value(any) slog.Attr             { return slog.Attr{} }
func (badAttrs) Text(fmt.Stringer) slog.Attr     { return slog.Attr{} }
func (badAttrs) Count(int) slog.Attr             { return slog.Attr{} }

func TestNoAttrTakesARequestURLOrText(t *testing.T) {
	t.Parallel()
	if found := takesText(reflect.TypeFor[Attrs]()); len(found) > 0 || reflect.TypeFor[Attrs]().NumMethod() == 0 {
		t.Errorf("Attr's methods take a URL or text: %q", found)
	}
	want := []string{"Path string", "Request *http.Request", "Text fmt.Stringer", "URL *url.URL", "Value interface {}"}
	if found := takesText(reflect.TypeFor[badAttrs]()); !slices.Equal(found, want) {
		t.Errorf("the check found %q in badAttrs, want %q", found, want)
	}
}

// A crash is logged and reported as one line of the traceback's frames under a constant type, and nothing else: not
// its first line, where the runtime prints a panic's value, nor a traceback that value forges.
func TestACrashIsLoggedAsItsFramesAlone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var r reports
		out := logtest.New(t)
		real := debug.Stack()
		forged := "goroutine 1 [running]:\nmain." + logtest.Sentinel + "()\n\t" + logtest.Sentinel + ".go:1 +0x1\n"
		Crash(NewReporting(out, &r), []byte("panic: "+logtest.Sentinel+" [recovered]\n"+forged+"\n"+string(real)))
		logtest.Clean(t, out, logtest.Line(slog.LevelError, Crashed)+`,"panic":"`+CrashType+`","frames":["runtime/debug.Stack `,
			`"telephone.computer/shared/logging.TestACrashIsLoggedAsItsFramesAlone.func1 `)

		if len(r.got) != 1 {
			t.Fatalf("%d reports, want one", len(r.got))
		}
		crash := r.got[0]
		if want := traceback.Frames(real); crash.Message() != Crashed ||
			crash.Exception() != CrashType || !slices.Equal(crash.Frames(), want) || crash.Transaction() != "" ||
			len(crash.Tags()) > 0 || len(crash.Extra()) > 0 {
			t.Errorf("the crash reported %+v, want %q of type %q with the frames %q", crash, Crashed, CrashType, want)
		}
		if form, holds := logtest.Holds(fmt.Sprintf("%+v", crash)); holds {
			t.Errorf("the report holds the sentinel, %s: %+v", form, crash)
		}
	})
}

// net/http logs a panic it recovers with the client's address, the value and the stack: "http: panic serving", or
// "http2: panic serving" from its HTTP/2 server. HTTPErrors turns either into a panic line with the frames alone.
func TestAPanicNetHTTPRecoversIsLoggedAsItsFramesAlone(t *testing.T) {
	t.Parallel()
	for _, prefix := range []string{"http: panic serving ", "http2: panic serving "} {
		t.Run(prefix, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				out := logtest.New(t)
				httpLog := slog.NewLogLogger(HTTPErrors(New(out)), slog.LevelError)
				httpLog.Printf("%s10.0.0.1:5: %s\n%s", prefix, logtest.Sentinel, debug.Stack())
				logtest.Clean(t, out, `"msg":"`+Panicked+`","frames":["runtime/debug.Stack `)
				if strings.Contains(out.String(), "10.0.0.1") {
					t.Errorf("the log holds the client's address:\n%s", out)
				}
			})
		})
	}
}
