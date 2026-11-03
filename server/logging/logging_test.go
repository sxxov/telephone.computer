package logging

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"runtime/debug"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/sensitive"
)

// sentinel stands for raw content, or a URL's secret path and query: no log may hold it.
const sentinel = "SENTINEL-raw-content"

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
	var out strings.Builder
	logger := New(&out)
	text := sensitive.NewText(sentinel)
	logger.Error("wrapped", Attr.Err(fmt.Errorf("upstream answered %v", text)))
	logger.Error("struct", Attr.Err(fmt.Errorf("upstream answered %+v", struct{ Body sensitive.Text }{text})))
	logger.Error("media", Attr.Err(fmt.Errorf("upload %v", sensitive.NewMedia([]byte(sentinel)))))
	logger.Error("bare", slog.Any("err", text)) // not made by Attr: dropped whatever it holds

	if strings.Contains(out.String(), sentinel) {
		t.Fatalf("the log holds raw content:\n%s", out.String())
	}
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
}

// Every attribute that Attr did not make is dropped, whatever its key: the "procedure" and "err" keys Attr uses
// included, so no request URL or query string reaches a log under them either.
func TestOnlyAttributesAttrMadeAreKept(t *testing.T) {
	t.Parallel()
	req := httptest.NewRequest(http.MethodGet, "/push/"+sentinel+"?q="+sentinel, nil)
	var out strings.Builder
	logger := New(&out)
	logger.Info("request", "procedure", req.URL.Path, "err", req.URL.RawQuery, slog.Any("url", req.URL))
	logger.Info("whole", slog.Any("err", req), "headers", req.Header)
	logger.Info("as a key", sentinel, 1)                   // a value passed where a key goes
	odd := []any{Attr.Files(2), sentinel}                  // vet refuses this written out; slog keys the lone value
	logger.Info("odd", odd...)                             // !BADKEY
	logger.Info("group", slog.Group("err", Attr.Files(1))) // Attr makes no groups
	logger.WithGroup("g").Info("under a group", Attr.Files(1))
	logger.With("text", sentinel, Attr.Applied(3)).Info("with", Attr.Files(4))
	logger.Info("forged", slog.Any("err", made{slog.StringValue("ok")}), slog.String("err", sentinel))

	if strings.Contains(out.String(), sentinel) {
		t.Fatalf("the log holds an attribute Attr did not make:\n%s", out.String())
	}
	for _, want := range []string{
		`"msg":"request","dropped":3}`,
		`"msg":"whole","dropped":2}`,
		`"msg":"as a key","dropped":1}`,
		`"msg":"odd","files":2,"dropped":1}`,
		`"msg":"group","dropped":1}`,
		`"msg":"under a group","dropped":1}`,
		`"applied":3,"files":4}`,
		`"msg":"forged","err":"ok","dropped":1}`, // made is unexported: only this package's test can forge one
	} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("the log lacks %s:\n%s", want, out.String())
		}
	}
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
	var out strings.Builder
	SetDefault(New(&out))
	log.Printf("dependency failed: %s", sentinel)
	log.Print(sentinel)
	slog.Info(sentinel, "k", sentinel)
	slog.Default().With("k", sentinel).WithGroup(sentinel).Warn(sentinel, sentinel, 1)

	if strings.Contains(out.String(), sentinel) {
		t.Fatalf("other code's text reached the log:\n%s", out.String())
	}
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
}

// An HTTP client's error quotes the URL it called, query included; Attr.Err keeps only the operation and the cause.
func TestAnErrorKeepsNoURL(t *testing.T) {
	t.Parallel()
	called := &url.Error{Op: "Get", URL: "https://api.example/v1/" + sentinel + "?key=" + sentinel,
		Err: errors.New("connection refused")}
	var out strings.Builder
	New(&out).Error("upstream failed", Attr.Err(fmt.Errorf("ask %s: %w", sentinel, called)))
	if strings.Contains(out.String(), sentinel) || !strings.Contains(out.String(), `"err":"Get: connection refused"`) {
		t.Fatalf("the error kept its URL or lost its cause:\n%s", out.String())
	}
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

//go:noinline
func traceback(_ string, n int) []byte {
	if n > 0 {
		return traceback(sentinel, n-1)
	}
	return debug.Stack()
}

func TestFramesKeepFunctionsAndLinesWithoutArguments(t *testing.T) {
	t.Parallel()
	got := frames(traceback(sentinel, 2))
	var ours int
	for _, frame := range got {
		if strings.Contains(frame, "0x") || strings.HasSuffix(frame, ")") {
			t.Errorf("frame %q keeps argument words or a pc offset", frame)
		}
		if strings.HasPrefix(frame, "telephone.computer/server/logging.traceback ") &&
			strings.Contains(frame, "logging_test.go:") {
			ours++
		}
	}
	if ours != 3 {
		t.Errorf("found %d traceback frames, want 3, in:\n%s", ours, strings.Join(got, "\n"))
	}
}

// net/http prints the panic's value before the stack, so a value can forge a traceback; only the real one, the last,
// is read.
func TestFramesIgnoreATracebackForgedByThePanicValue(t *testing.T) {
	t.Parallel()
	forged := "goroutine 1 [running]:\nmain." + sentinel + "()\n\t" + sentinel + ".go:1 +0x1\n"
	message := "http: panic serving 10.0.0.1:5: " + forged + "\n" + string(traceback("", 0))
	got := frames([]byte(message))
	if len(got) == 0 || strings.Contains(strings.Join(got, "\n"), sentinel) {
		t.Fatalf("frames %q hold the panic value's forgery, or nothing", got)
	}
	if frames([]byte(sentinel)) != nil {
		t.Error("a message without a traceback gave frames")
	}
}
