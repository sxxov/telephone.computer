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
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging/traceback"
	"telephone.computer/shared/sensitive"
)

// The tests that log run in a bubble: logging is synchronous, so a line the log never gets fails sink.Clean at
// once.

// parseLines returns each JSON line of out as a map, failing on one that is not JSON.
func parseLines(out string) ([]map[string]json.RawMessage, error) {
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
		out := sink.New(t)
		logger := New(out)
		text := sensitive.NewText(sink.Sentinel)
		logger.Error("wrapped", Attr.LogErr(fmt.Errorf("upstream answered %v", text)))
		logger.Error("struct", Attr.LogErr(fmt.Errorf("upstream answered %+v", struct{ Body sensitive.Text }{text})))
		logger.Error("media", Attr.LogErr(fmt.Errorf("upload %v", sensitive.NewMedia([]byte(sink.Sentinel)))))
		logger.Error("bare", slog.Any("err", text)) // not made by Attr: dropped whatever it holds

		sink.Clean(t, out, `"msg":"bare"`)
		records, err := parseLines(out.String())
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
		req := httptest.NewRequest(http.MethodGet, "/push/"+sink.Sentinel+"?q="+sink.Sentinel, nil)
		out := sink.New(t)
		logger := New(out)
		logger.Info("request", "procedure", req.URL.Path, "err", req.URL.RawQuery, slog.Any("url", req.URL))
		logger.Info("whole", slog.Any("err", req), "headers", req.Header)
		logger.Info("as a key", sink.Sentinel, 1)                 // a value passed where a key goes
		odd := []any{Attr.LogFiles(2), sink.Sentinel}             // vet refuses this written out; slog keys the lone value
		logger.Info("odd", odd...)                                // !BADKEY
		logger.Info("group", slog.Group("err", Attr.LogFiles(1))) // Attr makes no groups
		logger.WithGroup("g").Info("under a group", Attr.LogFiles(1))
		logger.With("text", sink.Sentinel, Attr.LogApplied(3)).Info("with", Attr.LogFiles(4))
		logger.Info("forged", slog.Any("err", madeAttr{key: "err", value: slog.StringValue("ok")}),
			slog.String("err", sink.Sentinel))
		renamed := Attr.LogFiles(5)
		renamed.Key = sink.Sentinel // a value passed where a key goes, onto an attribute Attr made
		logger.Info("renamed", renamed)
		logger.With(renamed).Info("renamed with")

		sink.Clean(t, out,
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
		out := sink.New(t)
		SetDefault(New(out))
		log.Printf("dependency failed: %s", sink.Sentinel)
		log.Print(sink.Sentinel)
		slog.Info(sink.Sentinel, "k", sink.Sentinel)
		slog.Default().With("k", sink.Sentinel).WithGroup(sink.Sentinel).Warn(sink.Sentinel, sink.Sentinel, 1)

		sink.Clean(t, out, sink.FormatLine(slog.LevelWarn, otherMessage))
		records, err := parseLines(out.String())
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
		out := sink.New(t)
		logger := MakeReporting(out, &r).With(Attr.LogKind(apiv1.PushGateway_PUSH_GATEWAY_FCM),
			slog.String("user", sink.Sentinel))
		spec := connect.Spec{Procedure: "/api.v1.StateService/GetState"}
		const file = "tenants/5f0c9a3e.db" // an error's text the log keeps, which may name a user
		renamed := Attr.LogKind(apiv1.Platform_PLATFORM_IOS)
		renamed.Key = sink.Sentinel // a value passed where a key goes, onto a tag Attr made
		logger.Warn("deferred work failed", Attr.LogErr(errors.New("resend is down")))
		logger.Error("call failed", Attr.LogProcedure(spec), Attr.LogCode(connect.CodeInternal), Attr.LogElapsed(1500*time.Millisecond),
			Attr.LogFiles(5000), Attr.LogErr(errors.New(file)), "id", sink.Sentinel, renamed)
		logger.Error(Panicked, Attr.LogProcedure(spec), Attr.LogPanic(reflect.TypeFor[*url.Error]()), Attr.LogStack())
		sink.Clean(t, out, `"msg":"`+Panicked+`"`)

		if len(r.got) != 2 {
			t.Fatalf("%d reports, want one per Error line", len(r.got))
		}
		failed, panicked, fcm := r.got[0], r.got[1], apiv1.PushGateway_PUSH_GATEWAY_FCM.String()
		if failed.Message() != "call failed" || failed.Transaction() != spec.Procedure ||
			!maps.Equal(failed.CloneTags(), map[string]string{"kind": fcm, "code": "internal"}) ||
			!maps.Equal(failed.CloneExtra(), map[string]int64{"ms": 1500}) || failed.Exception() != "" ||
			len(failed.CloneFrames()) != 0 || !failed.Time().Equal(time.Now()) {
			t.Errorf("the failed call reported %+v", failed)
		}
		if panicked.Exception() != "*url.Error" || len(panicked.CloneFrames()) == 0 ||
			!strings.HasPrefix(panicked.CloneFrames()[0].Function, "runtime/debug.Stack") {
			t.Errorf("the panic reported %q with frames %v", panicked.Exception(), panicked.CloneFrames())
		}
		for _, rep := range r.got {
			if form, holds := sink.FindSentinel(fmt.Sprintf("%+v", rep)); holds || strings.Contains(fmt.Sprintf("%+v", rep), file) {
				t.Errorf("a report holds the sentinel (%s) or the error's text: %+v", form, rep)
			}
		}
	})
}

// An HTTP client's error quotes the URL it called, query included; Attr.LogErr keeps only the operation and the cause.
func TestAnErrorKeepsNoURL(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		called := &url.Error{Op: "Get", URL: "https://api.example/v1/" + sink.Sentinel + "?key=" + sink.Sentinel,
			Err: errors.New("connection refused")}
		out := sink.New(t)
		New(out).Error("upstream failed", Attr.LogErr(fmt.Errorf("ask %s: %w", sink.Sentinel, called)))
		sink.Clean(t, out, `"msg":"upstream failed","err":"Get: connection refused"}`)
	})
}

// selfWrapping is an error that wraps itself, as nothing stops an error doing.
type selfWrapping struct{}

func (e *selfWrapping) Error() string { return sink.Sentinel }

func (e *selfWrapping) Unwrap() error { return e }

// An error's class is its type and each wrapped error's, through either Unwrap, depth first, as reflect names them:
// never an error's text, or anything its Error or Format makes. An error that wraps itself is named maxErrClasses
// times.
func TestAnErrorsClassIsItsWrappedTypesAlone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		leaf := errors.New(sink.Sentinel)
		called := &url.Error{Op: sink.Sentinel, URL: sink.Sentinel, Err: leaf}
		joined := errors.Join(fmt.Errorf("one %s: %w", sink.Sentinel, leaf), called)
		out := sink.New(t)
		logger := New(out)
		logger.Error("joined", Attr.LogErrClass(fmt.Errorf("at %s: %w", sink.Sentinel, joined)))
		logger.Error("itself", Attr.LogErrClass(&selfWrapping{}))
		sink.Clean(t, out, `"msg":"joined","err_class":["*fmt.wrapError","*errors.joinError","*fmt.wrapError",`+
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

// findTextTakers returns each method of attrs, as "Method param", that takes a forbidden type or an interface one of
// them satisfies.
func findTextTakers(attrs reflect.Type) []string {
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

func (badAttrs) LogURL(*url.URL) slog.Attr          { return slog.Attr{} }
func (badAttrs) LogPath(string) slog.Attr           { return slog.Attr{} }
func (badAttrs) LogRequest(*http.Request) slog.Attr { return slog.Attr{} }
func (badAttrs) LogValue(any) slog.Attr             { return slog.Attr{} }
func (badAttrs) LogText(fmt.Stringer) slog.Attr     { return slog.Attr{} }
func (badAttrs) Count(int) slog.Attr                { return slog.Attr{} }

func TestNoAttrTakesARequestURLOrText(t *testing.T) {
	t.Parallel()
	if found := findTextTakers(reflect.TypeFor[Attrs]()); len(found) > 0 || reflect.TypeFor[Attrs]().NumMethod() == 0 {
		t.Errorf("Attr's methods take a URL or text: %q", found)
	}
	want := []string{"LogPath string", "LogRequest *http.Request", "LogText fmt.Stringer", "LogURL *url.URL", "LogValue interface {}"}
	if found := findTextTakers(reflect.TypeFor[badAttrs]()); !slices.Equal(found, want) {
		t.Errorf("the check found %q in badAttrs, want %q", found, want)
	}
}

// A crash is logged and reported as one line of the traceback's frames under a constant type, and nothing else: not
// its first line, where the runtime prints a panic's value, nor a traceback that value forges.
func TestACrashIsLoggedAsItsFramesAlone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var r reports
		out := sink.New(t)
		real := debug.Stack()
		forged := "goroutine 1 [running]:\nmain." + sink.Sentinel + "()\n\t" + sink.Sentinel + ".go:1 +0x1\n"
		Crash(MakeReporting(out, &r), []byte("panic: "+sink.Sentinel+" [recovered]\n"+forged+"\n"+string(real)))
		sink.Clean(t, out, sink.FormatLine(slog.LevelError, Crashed)+`,"panic":"`+CrashType+`","frames":["runtime/debug.Stack `,
			`"telephone.computer/shared/logging.TestACrashIsLoggedAsItsFramesAlone.func1 `)

		if len(r.got) != 1 {
			t.Fatalf("%d reports, want one", len(r.got))
		}
		crash := r.got[0]
		if want := traceback.ParseFrames(real); crash.Message() != Crashed ||
			crash.Exception() != CrashType || !slices.Equal(crash.CloneFrames(), want) || crash.Transaction() != "" ||
			len(crash.CloneTags()) > 0 || len(crash.CloneExtra()) > 0 {
			t.Errorf("the crash reported %+v, want %q of type %q with the frames %q", crash, Crashed, CrashType, want)
		}
		if form, holds := sink.FindSentinel(fmt.Sprintf("%+v", crash)); holds {
			t.Errorf("the report holds the sentinel, %s: %+v", form, crash)
		}
	})
}

// net/http logs a panic it recovers with the client's address, the value and the stack: "http: panic serving", or
// "http2: panic serving" from its HTTP/2 server. WrapHTTPErrors turns either into a panic line with the frames alone.
func TestAPanicNetHTTPRecoversIsLoggedAsItsFramesAlone(t *testing.T) {
	t.Parallel()
	for _, prefix := range []string{"http: panic serving ", "http2: panic serving "} {
		t.Run(prefix, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				out := sink.New(t)
				httpLog := slog.NewLogLogger(WrapHTTPErrors(New(out)), slog.LevelError)
				httpLog.Printf("%s10.0.0.1:5: %s\n%s", prefix, sink.Sentinel, debug.Stack())
				sink.Clean(t, out, `"msg":"`+Panicked+`","frames":["runtime/debug.Stack `)
				if strings.Contains(out.String(), "10.0.0.1") {
					t.Errorf("the log holds the client's address:\n%s", out)
				}
			})
		})
	}
}
