// Package chat writes what it holds to standard output and error in each way the rule refuses, and reads standard
// input, which the rule leaves alone.
package chat

import (
	"bufio"
	"fmt"
	"io"
	"log/slog"
	"os"
	stdout "os"
)

type Message struct{ Text string }

func Writes(m Message) {
	_, _ = os.Stderr.WriteString(m.Text)                  // want `^os\.Stderr writes to standard output or error, which the binds send to the device's log`
	_, _ = os.Stdout.Write([]byte(m.Text))                // want `^os\.Stdout writes to standard output or error`
	_, _ = io.WriteString(os.Stderr, m.Text)              // want `^os\.Stderr writes`
	_, _ = fmt.Fprintln(os.Stdout, m.Text)                // want `^os\.Stdout writes`
	_, _ = bufio.NewWriter(os.Stderr).WriteString(m.Text) // want `^os\.Stderr writes`
	_ = slog.New(slog.NewTextHandler(os.Stderr, nil))     // want `^os\.Stderr writes`
	_, _ = stdout.Stdout.WriteString(m.Text)              // want `^os\.Stdout writes`
	_, _ = io.Copy(os.Stdout, os.Stdin)                   // want `^os\.Stdout writes`
	_ = os.Stderr.Fd()                                    // want `^os\.Stderr writes`
}

// A writer kept in a variable, a field or a function value is refused where it is named.
var log io.Writer = os.Stderr // want `^os\.Stderr writes`

type sink struct{ w io.Writer }

func Kept(m Message) {
	w := os.Stdout // want `^os\.Stdout writes`
	_, _ = w.WriteString(m.Text)
	s := sink{w: os.Stderr} // want `^os\.Stderr writes`
	_, _ = io.WriteString(s.w, m.Text)
	out := &os.Stdout // want `^os\.Stdout writes`
	_ = out
}

// fmt's prints write to os.Stdout, called or taken as a value.
func Prints(m Message) {
	fmt.Print(m.Text)        // want `^fmt\.Print writes to standard output or error`
	fmt.Printf("%s", m.Text) // want `^fmt\.Printf writes`
	fmt.Println(m.Text)      // want `^fmt\.Println writes`
	p := fmt.Println         // want `^fmt\.Println writes`
	_, _ = p(m.Text)
	_ = fmt.Sprintf("%s", m.Text) // a string, which goes nowhere by itself
}

// Standard input is read, not written.
func Reads() {
	_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
}
