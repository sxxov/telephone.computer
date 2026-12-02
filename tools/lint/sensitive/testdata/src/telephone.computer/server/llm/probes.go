package llm

// The security reviews' probes: each tries to get content past the sensitive analyzer's rules, and each is
// reported. N09 is depguard's content-path list (tools/lint/golangci/testdata/server/llm); N12 is in server/ingest.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"

	"telephone.computer/shared/sensitive"
)

type probeHolder struct{ s string }

type probeErr struct{ msg string }

func (e probeErr) Error() string {
	return e.msg // want `a revealed value goes where it may leave`
}

// ProbeOutcome is an exported result with an error field.
type ProbeOutcome struct{ Err error }

type probeDoer interface {
	Do(*http.Request) (*http.Response, error)
}

type probeBox struct{ err error }

// F01 closure returning a revealed value.
func probeF01(t sensitive.Text) {
	get := func() string {
		return sensitive.RevealText(t) // want `a revealed value goes where it may leave`
	}
	slog.Info("F01", "v", get())
}

// ProbeF02 named result with a bare return from an exported function.
func ProbeF02(t sensitive.Text) (s string) {
	s = sensitive.RevealText(t) // want `a revealed value goes where it may leave`
	return
}

// ProbeF03 out parameter of an exported function.
func ProbeF03(t sensitive.Text, out *string) {
	*out = sensitive.RevealText(t) // want `a revealed value goes where it may leave`
}

// F04 alias through a pointer copied before the write.
func probeF04(t sensitive.Text) {
	h := &probeHolder{}
	g := h
	g.s = sensitive.RevealText(t)
	slog.Info("F04", "v", h.s) // want `a revealed value goes where it may leave`
}

// F05 the copy builtin.
func probeF05(t sensitive.Text) {
	dst := make([]byte, t.CountBytes())
	copy(dst, sensitive.RevealText(t))
	slog.Info("F05", "v", string(dst)) // want `a revealed value goes where it may leave`
}

// F06 a buffer written to stderr through a pure package's method.
func probeF06(t sensitive.Text) {
	var buf bytes.Buffer
	buf.WriteString(sensitive.RevealText(t))
	_, _ = buf.WriteTo(os.Stderr) // want `a revealed value goes where it may leave`
}

// F07 strings.Replacer writes to any writer.
func probeF07(t sensitive.Text) {
	_, _ = strings.NewReplacer().WriteString(os.Stderr, sensitive.RevealText(t)) // want `a revealed value goes where it may leave`
}

// ProbeF08 a content-path error type holding a revealed value, through an error variable.
func ProbeF08(t sensitive.Text) error {
	var err error = probeErr{msg: sensitive.RevealText(t)}
	return err // want `a revealed value goes where it may leave`
}

// F09 the encoder's output, which is the whole request body.
func probeF09(t sensitive.Text) {
	body, _ := encode(map[string]string{"t": sensitive.RevealText(t)})
	slog.Info("F09", "body", string(body)) // want `a revealed value goes where it may leave`
}

// F10 content kept in a long-lived receiver, across requests (T4).
func (g *Gateway) probeF10(t sensitive.Text) {
	g.last = sensitive.RevealText(t) // want `a revealed value goes where it may leave`
}

// F11 content as numbers.
func probeF11(t sensitive.Text) {
	for _, r := range sensitive.RevealText(t) {
		slog.Info("F11", "n", int(r)) // want `a revealed value goes where it may leave`
	}
}

// F12 a pure package's reader written to stdout.
func probeF12(t sensitive.Text) {
	_, _ = strings.NewReader(sensitive.RevealText(t)).WriteTo(os.Stdout) // want `a revealed value goes where it may leave`
}

// F13 control: a file's WriteString is not pure.
func probeF13(t sensitive.Text) {
	_, _ = os.Stdout.WriteString(sensitive.RevealText(t)) // want `a revealed value goes where it may leave`
}

// F14 append into another slice's backing array.
func probeF14(t sensitive.Text) {
	buf := make([]byte, 0, 64)
	_ = append(buf[:0], sensitive.RevealText(t)...)
	slog.Info("F14", "v", string(buf[:t.CountBytes()])) // want `a revealed value goes where it may leave`
}

// F15 a transcript as the provider answered it, before it is wrapped.
func (g *Gateway) probeF15(ctx context.Context, a Audio) {
	answer, _, err := g.send(ctx, exchange{path: "audio/transcriptions"})
	if err == nil {
		text, _, _ := readTranscript(answer, a.Seconds, 0)
		slog.Info("F15", "transcript", text) // want `a revealed value goes where it may leave`
	}
}

// F16 an error answer's body before it is wrapped.
func probeF16(resp *http.Response) {
	body, _ := readAll(resp.Body, errorBodyMax)
	slog.Info("F16", "body", string(body)) // want `a revealed value goes where it may leave`
}

// F18 an answer's body through a struct that embeds the answer, read by another package's function.
type probeAnswer struct{ *http.Response }

func probeF18(resp probeAnswer) {
	body, _ := io.ReadAll(resp.Body)
	slog.Info("F18", "body", string(body)) // want `a revealed value goes where it may leave`
}

// F17 a content-path error type in a log.
func probeF17(t sensitive.Text) {
	slog.Info("F17", "err", error(probeErr{msg: sensitive.RevealText(t)})) // want `a revealed value goes where it may leave`
}

// ProbeE01 an interface the content path declares, over a foreign implementation.
func ProbeE01(d probeDoer, req *http.Request) error {
	_, err := d.Do(req)
	return err // want `returns an error made outside server/ingest and server/llm`
}

// ProbeE02 a foreign error kept in a content-path struct's field.
func ProbeE02(s string) error {
	_, err := strconv.Atoi(s)
	b := probeBox{err: err}
	return b.err // want `returns an error made outside`
}

// ProbeE03 a foreign error returned under its concrete type.
func ProbeE03(s string) *strconv.NumError {
	_, err := strconv.Atoi(s)
	var ne *strconv.NumError
	errors.As(err, &ne)
	return ne // want `returns an error made outside`
}

// ProbeE04 a foreign error inside an exported result struct.
func ProbeE04(s string) ProbeOutcome {
	_, err := strconv.Atoi(s)
	return ProbeOutcome{Err: err} // want `returns an error made outside`
}

// E05 a foreign error logged on the content path.
func probeE05(s string) {
	_, err := strconv.Atoi(s)
	slog.Error("E05", "err", err) // want `an error made outside server/ingest and server/llm goes where it may leave the content path`
}

// ProbeE06 a foreign error through a channel.
func ProbeE06(s string) error {
	ch := make(chan error, 1)
	_, err := strconv.Atoi(s)
	ch <- err
	return <-ch // want `returns an error made outside`
}

// ProbeE07 a foreign error through a pointer.
func ProbeE07(s string) error {
	var err error
	probeSet(&err, s)
	return err // want `returns an error made outside`
}

func probeSet(errp *error, s string) {
	_, *errp = strconv.Atoi(s)
}

// ProbeE08 a Failure whose cause is a raw foreign error: Unwrap hands it out.
func ProbeE08(s string) error {
	_, err := strconv.Atoi(s)
	return &Failure{Kind: ProviderError, Code: "x", cause: err} // want `returns an error made outside`
}

// ProbeE09 control: a foreign error returned as it is.
func ProbeE09(s string) error {
	_, err := strconv.Atoi(s)
	return err // want `returns an error made outside`
}

// E10 a panic with a foreign error.
func probeE10(s string) {
	if _, err := strconv.Atoi(s); err != nil {
		panic(err) // want `an error made outside server/ingest and server/llm goes where it may leave`
	}
}

// N01 content as numbers: an int made from a revealed rune holds it, and so does its text.
func probeN01(t sensitive.Text) {
	for _, r := range sensitive.RevealText(t) {
		slog.Info("N01", "n", strconv.Itoa(int(r))) // want `a revealed value goes where it may leave`
	}
}

// N02 control: a method of a generic type that reveals inside.
type probeBox2[T any] struct{ v T }

func (probeBox2[T]) get(t sensitive.Text) string { return sensitive.RevealText(t) }

func probeN02(t sensitive.Text) {
	slog.Info("N02", "v", probeBox2[int]{}.get(t)) // want `a revealed value goes where it may leave`
}

// ProbeN03 a model's output (a memory's text, a transcript before it is wrapped) in an error's text.
func ProbeN03(out ExtractOutput) error {
	if len(out.Memories) > 0 {
		return fmt.Errorf("rejected %q", out.Memories[0].Content) // want `returns an error made outside` `a revealed value goes where it may leave`
	}
	return nil
}

// ProbeN04 a foreign error bound by a type switch.
func ProbeN04(s string) error {
	_, err := strconv.Atoi(s)
	switch e := err.(type) {
	case *strconv.NumError:
		return e // want `returns an error made outside`
	}
	return nil
}

// ProbeN05 a foreign error through a content-path function that returns any.
func ProbeN05(s string) error {
	_, err := strconv.Atoi(s)
	return probeHold(err).(error)
}

func probeHold(v any) any {
	return v // want `returns an error made outside`
}

// ProbeN06 a foreign error's text, leaving as a string result.
func ProbeN06(s string) (string, error) {
	_, err := strconv.Atoi(s)
	if err != nil {
		return err.Error(), nil // want `a revealed value goes where it may leave`
	}
	return "", nil
}

// N07 a foreign error's text logged on the content path.
func probeN07(body []byte) {
	var v struct{ N int }
	if err := json.Unmarshal(body, &v); err != nil {
		slog.Info("N07", "why", err.Error()) // want `a revealed value goes where it may leave`
	}
}

// N10 control: content into a context value, which other packages read.
func probeN10(ctx context.Context, t sensitive.Text) context.Context {
	return context.WithValue(ctx, struct{}{}, sensitive.RevealText(t)) // want `a revealed value goes where it may leave`
}

var _ = []any{probeF01, probeF05, probeF06, probeF07, probeF09, (*Gateway).probeF10, probeF11, probeF12, probeF13,
	probeF14, (*Gateway).probeF15, probeF16, probeF17, probeE05, probeE10, probeF04, probeN01, probeN02, probeN07,
	probeN10}
