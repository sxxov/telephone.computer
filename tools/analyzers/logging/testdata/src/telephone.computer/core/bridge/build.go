package bridge

import (
	"io"
	"os"

	"github.com/rs/zerolog"
	"go.mau.fi/zeroconfig"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
)

// Any other file builds no zerolog logger that writes or hooks: none given a writer, by New or Output, nor a hook, nor
// one zeroconfig compiles. Importing zerolog/log or zeroconfig is depguard's to refuse, so naming a zeroconfig type is
// no mark here. A logger that writes nothing is no risk.
func Build(hook zerolog.Hook) {
	_ = zerolog.New(os.Stderr)               // want `github.com/rs/zerolog.New gives a logger a writer: bridgev2's logger is bridge.Zerolog's`
	_ = Zerolog(os.Stderr).Output(os.Stderr) // want `\(github.com/rs/zerolog.Logger\).Output gives a logger a writer`
	_ = zerolog.Nop().Hook(hook)             // want `\(github.com/rs/zerolog.Logger\).Hook hands each hook`
	var config zeroconfig.Config
	_, _ = config.Compile()                  // want `\(\*go.mau.fi/zeroconfig.Config\).Compile compiles a logger`
	_ = zerolog.Nop().Level(0)
}

// compiles has Compile's method, which a *zeroconfig.Config converted to it would be called by.
type compiles interface{ Compile() (any, error) }

// A zeroconfig.Config reached through another package's field names no zeroconfig, but converted it can be compiled.
func Reached(config *bridgeconfig.Config) {
	var c compiles = &config.Logging // want `converts \*zeroconfig.Config, whose methods include \(\*go.mau.fi/zeroconfig.Config\).Compile, to bridge.compiles`
	_ = c
	_, _ = config.Logging.Writers[0].Compile() // want `\(\*go.mau.fi/zeroconfig.WriterConfig\).Compile compiles a writer to files and journald`
}

// outputs has Output's method, which a zerolog.Logger converted to it would be called by.
type outputs interface {
	Output(w io.Writer) zerolog.Logger
}

// A logger converted to an interface may be asserted to one with Output or Hook, and they called by another name.
func Converted() {
	var o outputs = zerolog.Nop() // want `converts zerolog.Logger, whose methods include \(github.com/rs/zerolog.Logger\).Output, to bridge.outputs`
	_ = o.Output(os.Stderr)
}

func output[T interface{ Output(w io.Writer) T }](t T) T { return t.Output(os.Stderr) }

// A logger as a type argument, which no conversion shows, reaches Output through the body's code.
func Instantiated() {
	_ = output(zerolog.Nop()) // want `instantiates output with zerolog.Logger, whose methods or its pointer's include \(github.com/rs/zerolog.Logger\).Output` `converts zerolog.Logger, whose methods include .*, to T`
}
