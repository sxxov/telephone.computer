package llm

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"telephone.computer/shared/sensitive"
)

// encode is the request encoder (scope.Encoders): a revealed value may go into it as it is, and what it writes holds
// it.
func encode(v any) ([]byte, error) {
	data, err := json.Marshal(v)
	return data, sensitive.WrapErr(err)
}

type wire struct{ Text string }

var leaked string

func Logged(t sensitive.Text) {
	log.Print(sensitive.RevealText(t)) // want `a revealed value goes where it may leave the content path`
}

func Printed(t sensitive.Text) {
	s := strings.TrimSpace(sensitive.RevealText(t))
	fmt.Println("text", s) // want `a revealed value goes where it may leave`
}

func Facts(t sensitive.Text) (int, bool) {
	s := sensitive.RevealText(t)
	return len(s) + utf8.RuneCountInString(s), strings.TrimSpace(s) == ""
}

func Rewrapped(t sensitive.Text) sensitive.Text {
	return sensitive.NewText(strings.ToUpper(sensitive.RevealText(t)) + "!")
}

// What the encoder writes is the request's body: it leaves only through the sender.
func Encoded(t sensitive.Text) ([]byte, error) {
	return encode(wire{Text: sensitive.RevealText(t)}) // want `a revealed value goes where it may leave`
}

func Inline(m sensitive.Media) ([]byte, error) {
	return encode([]wire{{Text: "data:" + base64.StdEncoding.EncodeToString(sensitive.RevealMedia(m))}}) // want `a revealed value goes where it may leave`
}

// An error made outside goes into the encoder as content does, and the encoder's body hands it to JSON.
func EncodedError(path string) ([]byte, error) {
	_, err := os.Stat(path)
	return encode(err) // want `a revealed value goes where it may leave`
}

// Its size is a fact.
func Size(t sensitive.Text) int {
	body, err := encode(wire{Text: sensitive.RevealText(t)})
	if err != nil {
		return 0
	}
	return len(body)
}

func Returned(t sensitive.Text) string {
	return sensitive.RevealText(t) // want `a revealed value goes where it may leave`
}

// revealed is unexported: what it returns stays with its callers, which are checked.
func revealed(t sensitive.Text) string { return sensitive.RevealText(t) }

func Helped(t sensitive.Text) {
	log.Print(revealed(t)) // want `a revealed value goes where it may leave`
}

// passed takes a revealed value from its caller, and is checked with it.
func passed(s string) {
	os.WriteFile("text", []byte(s), 0o600) // want `a revealed value goes where it may leave`
}

func Passes(t sensitive.Text) { passed(sensitive.RevealText(t)) }

func Stored(t sensitive.Text) {
	leaked = sensitive.RevealText(t) // want `a revealed value goes where it may leave`
}

func Buffered(t sensitive.Text) sensitive.Text {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(sensitive.RevealText(t)); err != nil {
		return sensitive.Text{}
	}
	return sensitive.NewText(out.String())
}

func BufferLogged(t sensitive.Text) {
	var out bytes.Buffer
	out.WriteString(sensitive.RevealText(t))
	log.Print(out.String()) // want `a revealed value goes where it may leave`
}

// A buffer a package variable holds outlives the request.
var shared bytes.Buffer

func BufferShared(t sensitive.Text) {
	shared.WriteString(sensitive.RevealText(t)) // want `a revealed value goes where it may leave`
}

func Streamed(t sensitive.Text) {
	json.NewEncoder(os.Stdout).Encode(sensitive.RevealText(t)) // want `a revealed value goes where it may leave`
}

// A send on a channel the caller gave goes to the caller.
func Sent(t sensitive.Text, ch chan string) {
	ch <- sensitive.RevealText(t) // want `a revealed value goes where it may leave`
}

func Received(t sensitive.Text) sensitive.Text {
	ch := make(chan string, 1)
	ch <- sensitive.RevealText(t)
	return sensitive.NewText(<-ch)
}

func ReceivedLogged(t sensitive.Text) {
	ch := make(chan string, 1)
	ch <- sensitive.RevealText(t)
	log.Print(<-ch) // want `a revealed value goes where it may leave`
}

func Ranged(t sensitive.Text) int {
	n := 0
	for _, r := range sensitive.RevealText(t) {
		n += utf8.RuneLen(r)
	}
	return n
}

func ForeignType(t sensitive.Text) bool {
	p := &os.PathError{Path: sensitive.RevealText(t)} // want `a revealed value goes where it may leave`
	return p != nil
}

func ForeignField(t sensitive.Text, p *os.PathError) {
	p.Path = sensitive.RevealText(t) // want `a revealed value goes where it may leave`
}

// apply runs the function it is given: what a literal returns comes back to the call, which the rule follows.
func apply(get func() string) string { return get() }

func Applied(t sensitive.Text) sensitive.Text {
	return sensitive.NewText(apply(func() string { return sensitive.RevealText(t) }))
}

func AppliedLogged(t sensitive.Text) {
	log.Print(apply(func() string { return sensitive.RevealText(t) })) // want `a revealed value goes where it may leave`
}

// A pure function runs a literal with what it was given.
func Mapped(t sensitive.Text) sensitive.Text {
	return sensitive.NewText(strings.Map(func(r rune) rune {
		log.Print(r) // want `a revealed value goes where it may leave`
		return unicode.ToUpper(r)
	}, sensitive.RevealText(t)))
}

func Indexed(t sensitive.Text) int {
	return strings.IndexFunc(sensitive.RevealText(t), unicode.IsSpace)
}

// A function that returns nothing does more than compute.
func Reversed(t sensitive.Text) {
	runes := []rune(sensitive.RevealText(t))
	slices.Reverse(runes) // want `a revealed value goes where it may leave`
}

// A map's key is kept, in the map.
func Keyed(t sensitive.Text) int {
	seen := map[string]int{}
	seen[sensitive.RevealText(t)]++
	for key := range seen {
		log.Print(key) // want `a revealed value goes where it may leave`
	}
	return len(seen)
}

// A foreign error's field holds what it was given.
func NumLogged(s string) {
	_, err := strconv.Atoi(s)
	var ne *strconv.NumError
	if errors.As(err, &ne) {
		log.Print(ne.Num) // want `a revealed value goes where it may leave`
	}
}
