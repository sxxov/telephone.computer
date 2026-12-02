// Package traceback reads a goroutine traceback as Go prints it (debug.Stack, a crash, net/http's recovered panic)
// into its frames: functions and lines, without the argument words Go prints beside each function. A tap's or a
// handler's arguments can be raw values, which Go prints in hex, so the frames are all a log, an error report or a
// crash output keeps of a traceback. Each file is as the build prints it: every build passes -trimpath (mise.toml's
// GOFLAGS, server/Dockerfile), which prints a file as its import path, never where a machine keeps it.
package traceback

import (
	"strconv"
	"strings"
)

// Frame is one frame of a goroutine's stack: its function, and the file and line it was at. It is written as
// "function file:line".
type Frame struct {
	Function, File string
	Line           int
}

func (f Frame) String() string {
	if f.Line == 0 {
		return f.Function + " " + f.File
	}
	return f.Function + " " + f.File + ":" + strconv.Itoa(f.Line)
}

// MarshalText writes the frame as String does, so a log line's frames are strings.
func (f Frame) MarshalText() ([]byte, error) { return []byte(f.String()), nil }

// ParseFrames returns a goroutine traceback's frames, without the argument words Go prints beside each function or
// the pc offset and frame pointers beside each line. Everything before the traceback's last goroutine header is
// dropped: net/http and the runtime print the panic's value there, and a value could carry a header and frames of its
// own. So is everything after that goroutine's blank line, where the runtime prints a crash's registers. A frame is a
// function's line and, indented, its file's: the runtime's other lines, how many frames it elided or that another
// thread holds the stack, are passed over.
func ParseFrames(traceback []byte) []Frame {
	text := "\n" + string(traceback)
	start := strings.LastIndex(text, "\ngoroutine ")
	if start < 0 {
		return nil
	}
	goroutine, _, _ := strings.Cut(text[start+1:], "\n\n")
	lines := strings.Split(goroutine, "\n")[1:] // after the header
	var out []Frame
	for i := 1; i < len(lines); i++ {
		function, ok := parseFunction(lines[i-1])
		if !strings.HasPrefix(lines[i], "\t") || !ok {
			continue // not a file's line, or one that follows no function's
		}
		f := Frame{Function: function, File: strings.TrimPrefix(lines[i], "\t")}
		for _, after := range lineEnds {
			f.File, _, _ = strings.Cut(f.File, after)
		}
		if colon := strings.LastIndexByte(f.File, ':'); colon >= 0 {
			if line, err := strconv.Atoi(f.File[colon+1:]); err == nil && line > 0 {
				f.File, f.Line = f.File[:colon], line
			}
		}
		out = append(out, f)
	}
	return out
}

// lineEnds start what the runtime may print after a frame's file and line: its pc's offset in the function, unless the
// pc is at the function's start, and then, in a crash, the frame's pointers.
var lineEnds = []string{" +0x", " fp=0x"}

// parseFunction returns the function a frame's first line names, without its argument list, if the line is a
// function's: a name followed by its arguments in parentheses, or where a goroutine was created. A line that is only an
// argument list, as a crash whose output lost writes could leave, names none.
func parseFunction(line string) (string, bool) {
	if strings.HasPrefix(line, "created by ") {
		return line, true
	}
	if open := strings.LastIndexByte(line, '('); open > 0 && strings.HasSuffix(line, ")") {
		return line[:open], true
	}
	return "", false
}
