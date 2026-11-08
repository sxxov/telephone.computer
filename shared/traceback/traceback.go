// Package traceback reads a goroutine traceback as Go prints it (debug.Stack, a crash, net/http's recovered panic)
// into its frames: functions and lines, without the argument words Go prints beside each function, and each file as
// its import path, never where a machine keeps it. A tap's or a handler's arguments can be raw values, which Go prints
// in hex, so the frames are all a log, an error report or a crash output keeps of a traceback.
package traceback

import (
	"path"
	"reflect"
	"runtime"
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
		function, ok := functionOf(lines[i-1])
		if !strings.HasPrefix(lines[i], "\t") || !ok {
			continue // not a file's line, or one that follows no function's
		}
		f := Frame{Function: function, File: strings.TrimPrefix(lines[i], "\t")}
		if offset := strings.LastIndex(f.File, " +0x"); offset >= 0 {
			f.File = f.File[:offset]
		}
		if colon := strings.LastIndexByte(f.File, ':'); colon >= 0 {
			if line, err := strconv.Atoi(f.File[colon+1:]); err == nil && line > 0 {
				f.File, f.Line = f.File[:colon], line
			}
		}
		f.File = importPath(f.File)
		out = append(out, f)
	}
	return out
}

// functionOf returns the function a frame's first line names, without its argument list, if the line is a function's:
// a name followed by its arguments in parentheses, or where a goroutine was created. A line that is only an argument
// list, as a crash whose output lost writes could leave, names none.
func functionOf(line string) (string, bool) {
	if strings.HasPrefix(line, "created by ") {
		return line, true
	}
	if open := strings.LastIndexByte(line, '('); open > 0 && strings.HasSuffix(line, ")") {
		return line[:open], true
	}
	return "", false
}

// root is a directory a build finds files under, and the import path it stands for.
type root struct{ dir, importPath string }

// roots are where a build without -trimpath, as `go run` makes, finds its own files, which it then prints as they are
// on the machine that built it, under a user's home: Go's packages, in GOROOT/src, and the repository's, each of whose
// modules is named for its directory. A -trimpath build prints import paths already, and has none. Frames reads the
// tracebacks of the process it runs in, or, for a crash, of the same binary, so this build's are a traceback's.
var roots = func() []root {
	var out []root
	callers := make([]uintptr, 1)
	runtime.Callers(0, callers) // runtime.Callers itself, in GOROOT/src/runtime
	called, _ := runtime.CallersFrames(callers).Next()
	if dir, ok := strings.CutSuffix(path.Dir(called.File), "runtime"); ok && dir != "" {
		out = append(out, root{dir: dir})
	}
	_, own, _, _ := runtime.Caller(0)
	repository, dir, _ := strings.Cut(reflect.TypeFor[Frame]().PkgPath(), "/") // telephone.computer, shared/traceback
	if at, ok := strings.CutSuffix(path.Dir(own), dir); ok && at != repository+"/" {
		out = append(out, root{dir: at, importPath: repository + "/"})
	}
	return out
}()

// importPath returns file as -trimpath prints it, its import path: under one of roots, or in Go's module cache. A file
// elsewhere, such as one cgo generates, keeps its name alone.
func importPath(file string) string {
	for _, r := range roots {
		if rest, ok := strings.CutPrefix(file, r.dir); ok {
			return r.importPath + rest
		}
	}
	const cache = "/pkg/mod/"
	if at := strings.LastIndex(file, cache); at >= 0 {
		return file[at+len(cache):]
	}
	if path.IsAbs(file) {
		return path.Base(file)
	}
	return file
}
