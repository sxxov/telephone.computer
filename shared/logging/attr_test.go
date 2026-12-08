package logging

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	"telephone.computer/shared/harness/sink"
)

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
