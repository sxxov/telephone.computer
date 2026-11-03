package llm

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"strings"
	"unicode/utf8"

	"telephone.computer/shared/sensitive"
)

// encode is the request encoder (scope.Encoders): a revealed value may go into it as it is.
func encode(v any) ([]byte, error) {
	data, err := json.Marshal(v)
	return data, sensitive.NewErr(err)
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

func Encoded(t sensitive.Text) ([]byte, error) {
	return encode(wire{Text: sensitive.RevealText(t)})
}

func Inline(m sensitive.Media) ([]byte, error) {
	return encode([]wire{{Text: "data:" + base64.StdEncoding.EncodeToString(sensitive.RevealMedia(m))}})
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

func Streamed(t sensitive.Text) {
	json.NewEncoder(os.Stdout).Encode(sensitive.RevealText(t)) // want `a revealed value goes where it may leave`
}

func Sent(t sensitive.Text, ch chan string) {
	ch <- sensitive.RevealText(t) // want `a revealed value goes where it may leave`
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
