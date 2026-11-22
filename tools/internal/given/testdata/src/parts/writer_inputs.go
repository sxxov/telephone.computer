package parts

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"strings"
)

func writerInputs(any) {}

func WriterInputs(w io.Writer, buffered *bufio.Writer) {
	var b bytes.Buffer
	b.Write([]byte("bytes")) // want `writer input \[\]byte\("bytes"\)`
	b.WriteByte('b')         // want `writer input 'b'`
	b.Grow(10)
	fmt.Fprint(&b, "printed") // want `writer input "printed"`
	writerInputs(b)

	var s strings.Builder
	s.WriteRune('r')         // want `writer input 'r'`
	s.WriteString("builder") // want `writer input "builder"`
	writerInputs(s)

	buffered.WriteString("buffered") // want `writer input "buffered"`
	writerInputs(buffered)

	w.Write([]byte("writer"))    // want `writer input \[\]byte\("writer"\)`
	io.Writer.Write(w, nil)      // want `writer input nil`
	io.WriteString(w, "string")  // want `writer input "string"`
	fmt.Fprintf(w, "%s", "arg")  // want `writer input "%s"` `writer input "arg"`
	fmt.Fprintln(w, "line", 123) // want `writer input "line"` `writer input 123`
	writerInputs(w)

	n := namesake{}
	n.Write("namesake")
	writerInputs(n)
}

type namesake struct{}

func (namesake) Write(string) {}
