package traceback

import (
	"context"
	"path"
	"runtime/debug"
	"runtime/pprof"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/logtest"
)

// text returns each frame as it is written.
func text(frames []Frame) []string {
	out := make([]string, len(frames))
	for i, f := range frames {
		out[i] = f.String()
	}
	return out
}

//go:noinline
func stack(_ string, n int) []byte {
	if n > 0 {
		return stack(logtest.Sentinel, n-1)
	}
	return debug.Stack()
}

// net/http and the runtime print the panic's value before the stack, so a value can forge a traceback, header and
// frames on lines of their own; only the real one, the last, is read. Inside it the runtime prints lines that are no
// frame: how many frames of a deep stack it elided and, for a goroutine another thread runs as a process crashes, that
// its stack is unavailable. Neither ends the frames, whose last is still where the goroutine was created; nor are a
// crash's registers, which the runtime prints after the goroutine, frames. A goroutine's labels, which can hold
// anything, Go prints quoted in its header, which is no frame. A build without -trimpath, as `go run` makes, prints
// each file where the machine that built it keeps it, under a user's home; a frame keeps the file as -trimpath prints
// it, its import path, under GOROOT, the repository or Go's module cache, or else its name alone.
func TestFramesKeepTheRealTracebacksFunctionsAndLinesAlone(t *testing.T) {
	t.Parallel()
	forged := "\ngoroutine 1 [running]:\nmain." + logtest.Sentinel + "()\n\t" + logtest.Sentinel + ".go:1 +0x1\n"
	shallow := text(Frames(stack("", 0)))
	created := shallow[len(shallow)-1] // where the test's goroutine was created
	_, createdBy, _ := strings.Cut(string(stack("", 0)), "\ncreated by ")
	deep := stack("", 120)
	var labelled []byte
	pprof.Do(t.Context(), pprof.Labels("k", logtest.Sentinel+forged), func(context.Context) { labelled = stack("", 0) })
	if !strings.Contains(string(deep), " frames elided...\n") || !strings.Contains(string(labelled), logtest.Sentinel) {
		t.Fatalf("the runtime elided no frame of 120 calls, or printed no label:\n%s\n%s", deep, labelled)
	}
	for name, tc := range map[string]struct {
		traceback []byte
		stacks    int      // the frames of stack the traceback holds, each kept
		holds     []string // how frames it holds start; with no stacks, none means the traceback gives no frames
	}{
		"a frame keeps its function and line, without argument words": {traceback: stack(logtest.Sentinel, 2), stacks: 3},
		"a traceback the panic value forges is ignored": {
			traceback: []byte("http: panic serving 10.0.0.1:5: " + forged + "\n" + string(stack("", 0))), stacks: 1,
		},
		"a message without a traceback gives no frames": {traceback: []byte(logtest.Sentinel)},
		"a deep stack's frames go on past those the runtime elides": {
			traceback: deep, stacks: 97, holds: []string{created}, // its first 50 frames, and its last 50
		},
		"a goroutine another thread runs keeps where it was created": {
			traceback: []byte("goroutine 9 gp=0x1 m=6 mp=0x2 [running]:\n\tgoroutine running on other thread; stack " +
				"unavailable\ncreated by " + createdBy + "\nr0      0x104\nlr      0x18575e1d0\n"),
			holds: []string{created},
		},
		"a goroutine's labels reach no frame": {traceback: labelled, stacks: 1},
		"a frame's argument list without its function is no frame": {holds: []string{"main.f main.go:2"},
			traceback: []byte("goroutine 1 [running]:\n(0xc000012345, 0x41)\n\tmain.go:1 +0x1\nmain.f(0x1)\n\tmain.go:2 +0x2\n")},
		"a file is its import path": {traceback: stack("", 0), stacks: 1, holds: []string{
			"runtime/debug.Stack runtime/debug/stack.go:",
			"telephone.computer/shared/traceback.stack telephone.computer/shared/traceback/traceback_test.go:",
		}},
		"a file outside the build's own keeps no part of where it is": {
			traceback: []byte("goroutine 1 [running]:\ngolang.org/x/sync/errgroup.(*Group).Wait(0x1)\n\t/Users/" +
				logtest.Sentinel + "/go/pkg/mod/golang.org/x/sync@v0.24.0/errgroup/errgroup.go:56 +0x28\n" +
				"main._Cfunc_f(0x1)\n\t/private/var/" + logtest.Sentinel + "/go-build1/b001/_cgo_gotypes.go:12 +0x1\n"),
			holds: []string{"golang.org/x/sync/errgroup.(*Group).Wait golang.org/x/sync@v0.24.0/errgroup/errgroup.go:56",
				"main._Cfunc_f _cgo_gotypes.go:12"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			frames := Frames(tc.traceback)
			got := text(frames)
			var stacks int
			for i, frame := range got {
				if strings.Contains(frame, "0x") || strings.HasSuffix(frame, ")") {
					t.Errorf("frame %q keeps argument words or a pc offset", frame)
				}
				if path.IsAbs(frames[i].File) {
					t.Errorf("frame %q keeps where the machine keeps its file", frame)
				}
				if strings.HasPrefix(frame, "telephone.computer/shared/traceback.stack ") &&
					strings.Contains(frame, "traceback_test.go:") {
					stacks++
				}
			}
			if form, holds := logtest.Holds(strings.Join(got, "\n")); holds {
				t.Errorf("frames hold the sentinel (%s), in:\n%s", form, strings.Join(got, "\n"))
			}
			if stacks != tc.stacks {
				t.Errorf("found %d stack frames, want %d, in:\n%s", stacks, tc.stacks, strings.Join(got, "\n"))
			}
			for _, want := range tc.holds {
				if !slices.ContainsFunc(got, func(frame string) bool { return strings.HasPrefix(frame, want) }) {
					t.Errorf("no frame starts %q, in:\n%s", want, strings.Join(got, "\n"))
				}
			}
			if tc.stacks == 0 && len(tc.holds) == 0 && frames != nil {
				t.Errorf("gave frames %q, want none", got)
			}
		})
	}
}
