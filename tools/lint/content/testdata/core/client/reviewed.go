package client

import (
	"bytes"
	"log"
	"log/slog"
	"os"
	"strings"

	"github.com/rs/zerolog"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

type c01 struct{ s string }

func c09(s string) { log.Print(s) } // want `passes content field fixture.v1.EchoRequest.text to log.Print, through s`

type c10 struct{ logf func(string, ...any) }

// Reviewed is the ways round the sink rule a security review tried in the core. A literal called in place, a method's
// receiver, a helper's parameter (in the helper), a builder written to and the control are reported. The rest are
// gaps the rule leaves in the core, which the threat model holds: a closure through a local, a local struct's field, a
// sink's function value, standard error, a secret as numbers and a logger in a field.
func Reviewed(r *fixturev1.EchoRequest, c *fixturev1.Credential, z zerolog.Logger, k c10) {
	log.Print(func() string { return r.Text }()) // want `passes content field fixture.v1.EchoRequest.text to log.Print`
	get := func() string { return r.GetText() }
	log.Print(get()) // C02 a closure through a local
	var b strings.Builder
	b.WriteString(r.Text)
	log.Print(b.String())                             // want `passes content field fixture.v1.EchoRequest.text to log.Print, through b`
	log.Print(bytes.NewBufferString(r.Text).String()) // want `passes content field fixture.v1.EchoRequest.text to log.Print`
	x := c01{s: r.Text}
	log.Print(x.s) // C05 a local struct's field
	logf := log.Printf
	logf("%s", r.Text)                   // C06 a sink's function value
	c09(r.Text)                          // C07 a helper's parameter, reported in c09
	_, _ = os.Stderr.WriteString(r.Text) // C08 standard error, which reaches logcat
	token := c.GetToken()
	for _, by := range []byte(token) {
		log.Print(int(by)) // C09 a secret as numbers
	}
	k.logf("%s", r.Text)                           // C10 a logger held in a field
	z.Info().Str("t", x.s).Msg("x")                // C11 zerolog with a local struct's field
	slog.Info("x", "t", strings.Fields(r.Text)[0]) // want `passes content field fixture.v1.EchoRequest.text to log/slog.Info`
}

type r2s string

func (s r2s) Upper() string { return strings.ToUpper(string(s)) }

// ReviewedAgain is the second round's forms of a literal called in place and a method's receiver, each reported.
func ReviewedAgain(r *fixturev1.EchoRequest) {
	log.Print(func() string { s := r.Text; return s }())          // want `passes content field fixture.v1.EchoRequest.text to log.Print, through s`
	log.Print((func() string { return r.Text })())                // want `passes content field fixture.v1.EchoRequest.text to log.Print`
	log.Print(func() (s string) { s = r.Text; return }())         // want `passes content field fixture.v1.EchoRequest.text to log.Print, through s`
	log.Print(r2s(r.Text).Upper())                                // want `passes content field fixture.v1.EchoRequest.text to log.Print`
	log.Print(strings.NewReplacer("a", "b").Replace(r.GetText())) // want `passes content field fixture.v1.EchoRequest.text to log.Print`
}
