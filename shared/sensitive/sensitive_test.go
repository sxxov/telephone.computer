package sensitive

import (
	"bytes"
	"context"
	"encoding/gob"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"log"
	"log/slog"
	"net"
	"net/url"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/harness/sink"
)

// The content, secret and identifier the tests wrap hold the sentinel, which sink.FindSentinel finds in any form a
// printer or an encoder writes it.
const (
	textContent       = sink.Sentinel + " 明天见"
	mediaContent      = "media " + sink.Sentinel
	secretContent     = "token." + sink.Sentinel
	identifierContent = sink.Sentinel
)

var (
	text       = NewText(textContent)
	media      = NewMedia([]byte(mediaContent))
	secret     = NewSecret(secretContent)
	identifier = NewIdentifier(identifierContent)
	// failure is a foreign error that quotes content, as a decoder's can, wrapped.
	failure = WrapErr(fmt.Errorf("invalid character in %q: %w", textContent, io.ErrUnexpectedEOF))
)

type exported struct {
	ID   string
	Body Text
	Blob Media
	Key  Secret
}

type unexported struct {
	id   string
	body Text
	blob Media
	key  Secret
}

type embedding struct {
	Text
	ID string
}

// values lists the shapes content reaches a printer or an encoder in. redacted says whether the shape lets the
// printer call the value's own methods, so that it shows Redacted; an unexported field does not, and then the content
// must still not show.
var values = []struct {
	name     string
	value    any
	redacted bool
}{
	{"a Text", text, true},
	{"a pointer to a Text", &text, true},
	{"the zero Text", Text{}, true},
	{"a Media", media, true},
	{"a pointer to a Media", &media, true},
	{"a Secret", secret, true},
	{"a pointer to a Secret", &secret, true},
	{"the zero Secret", Secret{}, true},
	{"an Identifier", identifier, true},
	{"an Identifier in an exported field", struct{ Doorbell Identifier }{identifier}, true},
	{"exported fields", exported{"m1", text, media, secret}, true},
	{"a pointer to exported fields", &exported{"m1", text, media, secret}, true},
	{"unexported fields", unexported{"m1", text, media, secret}, false},
	{"a pointer to unexported fields", &unexported{"m1", text, media, secret}, false},
	{"an embedding type redacts entirely", embedding{text, "m1"}, true},
	{"a slice", []Text{text, text}, true},
	{"a map", map[string]Media{"a": media}, true},
	{"a map of secrets", map[string]Secret{"a": secret}, true},
	{"an interface slice", []any{"m1", text, media, secret}, true},
	{"unexported fields in a slice", []unexported{{"m1", text, media, secret}}, false},
	{"an Err", failure, true},
	// fmt prints the outer error's Error() for every verb, %x as hex, which holds Redacted's bytes but not its text.
	{"an Err wrapped again", fmt.Errorf("upstream: %w", failure), false},
	{"an Err in a slice", []error{failure}, true},
	// An error of a value type prints by reflection what it quotes, as xml's does an element's name from its input.
	{"an Err held by value in an unexported field", struct{ failed Err }{*WrapErr(
		xml.UnmarshalError("expected element type <window> but have <" + textContent + ">")).(*Err)}, false},
}

func TestFormattingPrintsRedacted(t *testing.T) {
	verbs := []string{"%v", "%+v", "%#v", "%s", "%q", "%x", "%X", "%d", "%10s", "%-12v", "%T", "%p", "%w"}
	// fmt never hands these verbs to a value's methods: %T prints the type, and %p and %w on a value they do not fit
	// print it by reflection. The content must still not show.
	unredacted := []string{"%T", "%p", "%w"}
	for _, tc := range values {
		t.Run(tc.name, func(t *testing.T) {
			for _, verb := range verbs {
				output := fmt.Sprintf(verb, tc.value)
				wrapped := fmt.Errorf(verb, tc.value).Error()
				if form, held := sink.FindSentinel(output + "\n" + wrapped); held {
					t.Errorf("%s leaked, %s: %s, %s", verb, form, output, wrapped)
				}
				if tc.redacted && !slices.Contains(unredacted, verb) && !strings.Contains(output, Redacted) {
					t.Errorf("%s printed %s, without %s", verb, output, Redacted)
				}
			}
			for name, output := range map[string]string{
				"Sprint":   fmt.Sprint(tc.value),
				"Sprintln": fmt.Sprintln(tc.value),
				"Errorf":   fmt.Errorf("upstream answered %v: %w", tc.value, io.EOF).Error(),
			} {
				if form, held := sink.FindSentinel(output); held {
					t.Errorf("%s leaked, %s: %s", name, form, output)
				}
			}
		})
	}
	for name, output := range map[string]string{
		"String":          text.String(),
		"GoString":        media.GoString(),
		"Secret.String":   secret.String(),
		"Secret.GoString": secret.GoString(),
	} {
		if output != Redacted {
			t.Errorf("%s = %q, want %q", name, output, Redacted)
		}
	}
}

func TestLoggingPrintsRedacted(t *testing.T) {
	loggers := []struct {
		name string
		log  func(buffer *bytes.Buffer, value any)
	}{
		{"log.Printf", func(buffer *bytes.Buffer, value any) { log.New(buffer, "", 0).Printf("window %v", value) }},
		{"slog JSON", func(buffer *bytes.Buffer, value any) {
			slog.New(slog.NewJSONHandler(buffer, nil)).Info("window", "value", value)
		}},
		{"slog text", func(buffer *bytes.Buffer, value any) {
			slog.New(slog.NewTextHandler(buffer, nil)).Info("window", "value", value)
		}},
		{"slog group and With", func(buffer *bytes.Buffer, value any) {
			slog.New(slog.NewJSONHandler(buffer, nil)).With("first", value).WithGroup("g").Info("window", slog.Any("value", value))
		}},
	}
	for _, tc := range values {
		for _, logger := range loggers {
			t.Run(tc.name+"/"+logger.name, func(t *testing.T) {
				var buffer bytes.Buffer
				logger.log(&buffer, tc.value)
				output := buffer.String()
				if form, held := sink.FindSentinel(output); held {
					t.Errorf("leaked, %s: %s", form, output)
				}
				if tc.redacted && !strings.Contains(output, Redacted) {
					t.Errorf("logged %s, without %s", output, Redacted)
				}
			})
		}
	}
}

func TestEncodingPrintsRedacted(t *testing.T) {
	var nothing *Text
	cases := []struct {
		name, encoding string
		value          any
		want           string
	}{
		{"a Text", "json", text, `"[redacted]"`},
		{"a pointer to a Text", "json", &text, `"[redacted]"`},
		{"a nil pointer to a Text", "json", nothing, `null`},
		{"a Media", "json", media, `"[redacted]"`},
		{"a Secret", "json", secret, `"[redacted]"`},
		{"an Identifier", "json", identifier, `"[redacted]"`},
		{"an Identifier in an exported field", "json", struct{ Doorbell Identifier }{identifier}, `{"Doorbell":"[redacted]"}`},
		{
			"exported fields", "json", exported{"m1", text, media, secret},
			`{"ID":"m1","Body":"[redacted]","Blob":"[redacted]","Key":"[redacted]"}`,
		},
		{"unexported fields are left out", "json", unexported{"m1", text, media, secret}, `{}`},
		{"an embedding type redacts entirely", "json", embedding{text, "m1"}, `"[redacted]"`},
		{"a slice", "json", []Text{text, {}}, `["[redacted]","[redacted]"]`},
		{"a map", "json", map[string]Media{"a": media}, `{"a":"[redacted]"}`},
		{"an Err", "json", failure, `"[redacted]"`},
		{
			"a text marshaler in XML", "xml", struct {
				XMLName xml.Name `xml:"window"`
				Body    Text     `xml:"body"`
				Kind    Text     `xml:"kind,attr"`
			}{Body: text, Kind: text},
			`<window kind="[redacted]"><body>[redacted]</body></window>`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var encoded []byte
			var err error
			if tc.encoding == "xml" {
				encoded, err = xml.Marshal(tc.value)
			} else {
				encoded, err = json.Marshal(tc.value)
			}
			if err != nil {
				t.Fatal(err)
			}
			if string(encoded) != tc.want {
				t.Errorf("encoded %s, want %s", encoded, tc.want)
			}
		})
	}
}

// encoding/gob ignores MarshalText and sees no exported fields, so it refuses a sensitive value wherever it sits,
// loudly, and writes nothing of it.
func TestGobRefuses(t *testing.T) {
	cases := []struct {
		name  string
		value any
	}{
		{"a Text", text},
		{"a pointer to a Text", &text},
		{"a Media", media},
		{"a Secret", secret},
		{"exported fields", exported{"m1", text, media, secret}},
		{"an embedding type", embedding{text, "m1"}},
		{"a slice", []Text{text, text}},
		{"a map", map[string]Media{"a": media}},
		{"an Err", failure},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var buffer bytes.Buffer
			err := gob.NewEncoder(&buffer).Encode(tc.value)
			if err == nil || !strings.Contains(err.Error(), "no exported fields") {
				t.Errorf("encoding error %v, want a refusal", err)
			}
			if form, held := sink.FindSentinel(buffer.String()); held {
				t.Errorf("leaked, %s: %q", form, buffer.String())
			}
		})
	}
}

func TestRevealReturnsTheContent(t *testing.T) {
	handed := []byte("bytes")
	cases := []struct {
		name      string
		got, want any
	}{
		{"a Text", RevealText(text), textContent},
		{"the zero Text", RevealText(Text{}), ""},
		{"an empty Text", RevealText(NewText("")), ""},
		{"a Media", string(RevealMedia(media)), mediaContent},
		{"the zero Media", RevealMedia(Media{}) == nil, true},
		{"a nil Media", RevealMedia(NewMedia(nil)) == nil, true},
		{"a Media's bytes are not copied", &RevealMedia(NewMedia(handed))[0] == &handed[0], true},
		{"a Secret", RevealSecret(secret), secretContent},
		{"the zero Secret", RevealSecret(Secret{}), ""},
	}
	for _, tc := range cases {
		if tc.got != tc.want {
			t.Errorf("%s: revealed %v, want %v", tc.name, tc.got, tc.want)
		}
	}
}

// A text column reads into a Text whatever form the driver hands it in, and a driver's reused buffer does not reach
// into the Text afterwards.
func TestScanWrapsATextColumn(t *testing.T) {
	reused := []byte(textContent)
	cases := []struct {
		name string
		src  any
		want string
	}{
		{"a string", textContent, textContent},
		{"bytes", reused, textContent},
		{"NULL", nil, ""},
	}
	for _, tc := range cases {
		got := NewText("before")
		if err := got.Scan(tc.src); err != nil {
			t.Fatalf("%s: Scan failed: %v", tc.name, err)
		}
		if buffer, ok := tc.src.([]byte); ok {
			copy(buffer, "overwritten by the driver")
		}
		if RevealText(got) != tc.want {
			t.Errorf("%s: Scan read other text than the column's", tc.name)
		}
	}
	var got Text
	if err := got.Scan(int64(7)); !errors.Is(err, errNotText) {
		t.Errorf("Scan of a number returned %v, want errNotText", err)
	}
}

func TestCountBytesCountsWithoutRevealing(t *testing.T) {
	cases := []struct {
		name      string
		got, want int
	}{
		{"a Text", text.CountBytes(), len(textContent)},
		{"the zero Text", Text{}.CountBytes(), 0},
		{"a Media", media.CountBytes(), len(mediaContent)},
		{"the zero Media", Media{}.CountBytes(), 0},
		{"a nil Media", NewMedia(nil).CountBytes(), 0},
		{"a Secret", secret.CountBytes(), len(secretContent)},
		{"the zero Secret", Secret{}.CountBytes(), 0},
	}
	for _, tc := range cases {
		if tc.got != tc.want {
			t.Errorf("%s: Len = %d, want %d", tc.name, tc.got, tc.want)
		}
	}
}

// An Err hides its text, not its kind: a caller still tells a deadline or a typed upstream failure apart, through
// errors.Is and errors.As, however deeply it is wrapped.
func TestErrKeepsIsAndAs(t *testing.T) {
	deadline := WrapErr(fmt.Errorf("reading %q: %w", textContent, context.DeadlineExceeded))
	var syntax, none *json.SyntaxError
	decoded := WrapErr(json.Unmarshal([]byte(`{"text":`+textContent), &struct{}{}))
	cases := []struct {
		name      string
		got, want bool
	}{
		{"Is finds the wrapped error", errors.Is(deadline, context.DeadlineExceeded), true},
		{"Is through another wrap", errors.Is(fmt.Errorf("llm: %w", deadline), context.DeadlineExceeded), true},
		{"Is refuses another error", errors.Is(deadline, context.Canceled), false},
		{"As finds the wrapped type", errors.As(fmt.Errorf("llm: %w", decoded), &syntax), true},
		{"As refuses another type", errors.As(deadline, &none), false},
		{"nil wraps to nil", WrapErr(nil) == nil, true},
		{"the zero Err is no error of any kind", errors.Is(&Err{}, io.EOF), false},
	}
	for _, tc := range cases {
		if tc.got != tc.want {
			t.Errorf("%s: %v, want %v", tc.name, tc.got, tc.want)
		}
	}
	if deadline.Error() != Redacted {
		t.Errorf("Error() = %q, want %q", deadline.Error(), Redacted)
	}
}

// An Err hands its error back only into a target of a concrete type the caller names, such as the *url.Error an HTTP
// client's failure holds, which shared/logging logs as its operation and cause. An interface names no type: it would
// take whichever error in the chain first has its methods, and that error's text prints the content the Err hides. An
// interface the Err itself fits takes the Err.
func TestErrHandsItsErrorOnlyToAConcreteTarget(t *testing.T) {
	t.Parallel()
	called := WrapErr(&url.Error{Op: "Post", URL: "https://api.example/v1?q=" + textContent, Err: io.ErrUnexpectedEOF})
	type unwrapper interface {
		error
		Unwrap() error
	}
	cases := []struct {
		name string
		// as reports whether errors.As or errors.AsType found a target, and what the target prints.
		as    func() (bool, string)
		found bool
	}{
		{"an interface the wrapped error fits", func() (bool, string) {
			var target interface{ Unwrap() error }
			return errors.As(failure, &target), fmt.Sprint(target)
		}, false},
		{"an interface, by AsType", func() (bool, string) {
			target, found := errors.AsType[unwrapper](failure)
			return found, fmt.Sprint(target)
		}, false},
		{"a named interface, through another wrap", func() (bool, string) {
			var target net.Error
			return errors.As(fmt.Errorf("llm: %w", called), &target), fmt.Sprint(target)
		}, false},
		{"an interface the Err itself fits", func() (bool, string) {
			var target fmt.Stringer
			return errors.As(failure, &target), fmt.Sprint(target)
		}, true},
		{"a concrete type, through another wrap", func() (bool, string) {
			var target *url.Error
			if !errors.As(fmt.Errorf("llm: %w", called), &target) {
				return false, ""
			}
			return true, target.Op + ": " + target.Err.Error()
		}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			found, printed := tc.as()
			if found != tc.found {
				t.Errorf("found %v, want %v", found, tc.found)
			}
			if form, held := sink.FindSentinel(printed); held {
				t.Errorf("leaked, %s: %s", form, printed)
			}
		})
	}
}
