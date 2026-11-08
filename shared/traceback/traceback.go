// Package traceback reads a goroutine traceback as Go prints it (debug.Stack, a crash, net/http's recovered panic)
// into its frames: functions and lines, without the argument words Go prints beside each function. A tap's or a
// handler's arguments can be raw values, which Go prints in hex, so the frames are all a log, an error report or a
// crash output keeps of a traceback.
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

// Frames returns a goroutine traceback's frames, without the argument words Go prints beside each function or the pc
// offset beside each line. Everything before the traceback's last goroutine header is dropped: net/http and the
// runtime print the panic's value there, and a value could carry a header and frames of its own. So is everything
// after that goroutine's blank line, where the runtime prints a crash's registers. A frame is a function's line and,
// indented, its file's: the runtime's other lines, how many frames it elided or that another thread holds the stack,
// are passed over.
func Frames(traceback []byte) []Frame {
	text := "\n" + string(traceback)
	start := strings.LastIndex(text, "\ngoroutine ")
	if start < 0 {
		return nil
	}
	goroutine, _, _ := strings.Cut(text[start+1:], "\n\n")
	lines := strings.Split(goroutine, "\n")[1:] // after the header
	var out []Frame
	for i := 1; i < len(lines); i++ {
		if !strings.HasPrefix(lines[i], "\t") || strings.HasPrefix(lines[i-1], "\t") {
			continue // not a file's line, or one that follows no function's
		}
		f := Frame{Function: lines[i-1], File: strings.TrimPrefix(lines[i], "\t")}
		if open := strings.LastIndexByte(f.Function, '('); open > 0 && strings.HasSuffix(f.Function, ")") {
			f.Function = f.Function[:open]
		}
		if offset := strings.LastIndex(f.File, " +0x"); offset >= 0 {
			f.File = f.File[:offset]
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
