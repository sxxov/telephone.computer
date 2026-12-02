package traceback

import (
	"context"
	"runtime/debug"
	"runtime/pprof"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/harness/sink"
)

// formatFrames returns each frame as it is written.
func formatFrames(frames []Frame) []string {
	out := make([]string, len(frames))
	for i, f := range frames {
		out[i] = f.String()
	}
	return out
}

//go:noinline
func captureStack(_ string, n int) []byte {
	if n > 0 {
		return captureStack(sink.Sentinel, n-1)
	}
	return debug.Stack()
}

// net/http and the runtime print the panic's value before the stack, so a value can forge a traceback, header and
// frames on lines of their own; only the real one, the last, is read. Inside it the runtime prints lines that are no
// frame: how many frames of a deep stack it elided and, for a goroutine another thread runs as a process crashes, that
// its stack is unavailable. Neither ends the frames, whose last is still where the goroutine was created; nor are a
// crash's registers, which the runtime prints after the goroutine, frames. A goroutine's labels, which can hold
// anything, Go prints quoted in its header, which is no frame. In a crash the runtime prints each frame's pointers
// after its line, and before them its pc's offset in the function, unless the pc is at the function's start.
func TestFramesKeepTheRealTracebacksFunctionsAndLinesAlone(t *testing.T) {
	t.Parallel()
	forged := "\ngoroutine 1 [running]:\nmain." + sink.Sentinel + "()\n\t" + sink.Sentinel + ".go:1 +0x1\n"
	shallow := formatFrames(ParseFrames(captureStack("", 0)))
	created := shallow[len(shallow)-1] // where the test's goroutine was created
	_, createdBy, _ := strings.Cut(string(captureStack("", 0)), "\ncreated by ")
	deep := captureStack("", 120)
	var labelled []byte
	pprof.Do(t.Context(), pprof.Labels("k", sink.Sentinel+forged), func(context.Context) {
		labelled = captureStack("", 0)
	})
	if !strings.Contains(string(deep), " frames elided...\n") || !strings.Contains(string(labelled), sink.Sentinel) {
		t.Fatalf("the runtime elided no frame of 120 calls, or printed no label:\n%s\n%s", deep, labelled)
	}
	for name, tc := range map[string]struct {
		traceback []byte
		stacks    int      // the frames of captureStack the traceback holds, each kept
		holds     []string // how frames it holds start; with no stacks, none means the traceback gives no frames
	}{
		"a frame keeps its function and line, without argument words": {traceback: captureStack(sink.Sentinel, 2), stacks: 3},
		"a traceback the panic value forges is ignored": {
			traceback: []byte("http: panic serving 10.0.0.1:5: " + forged + "\n" + string(captureStack("", 0))), stacks: 1,
		},
		"a message without a traceback gives no frames": {traceback: []byte(sink.Sentinel)},
		"a deep stack's frames go on past those the runtime elides": {
			traceback: deep, stacks: 97, holds: []string{created}, // its first 50 frames, and its last 50
		},
		"a goroutine another thread runs keeps where it was created": {
			traceback: []byte("goroutine 9 gp=0x1 m=6 mp=0x2 [running]:\n\tgoroutine running on other thread; stack " +
				"unavailable\ncreated by " + createdBy + "\nr0      0x104\nlr      0x18575e1d0\n"),
			holds: []string{created},
		},
		"a goroutine's labels reach no frame": {traceback: labelled, stacks: 1},
		"a crash's frame pointers reach no frame, with or without a pc offset": {
			traceback: []byte("goroutine 9 gp=0x1 m=nil [runnable]:\nmain.f.func1()\n\tmain.go:78 fp=0x8ef7 sp=0x8ef7 " +
				"pc=0x100b\nruntime.goexit({})\n\tasm_arm64.s:1039 +0x4 fp=0x8ef7 sp=0x8ef7 pc=0x100b\n"),
			holds: []string{"main.f.func1 main.go:78", "runtime.goexit asm_arm64.s:1039"},
		},
		"a frame's argument list without its function is no frame": {
			traceback: []byte("goroutine 1 [running]:\n(0xc000012345, 0x41)\n\tmain.go:1 +0x1\nmain.f(0x1)\n\tmain.go:2 +0x2\n"),
			holds:     []string{"main.f main.go:2"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			frames := ParseFrames(tc.traceback)
			got := formatFrames(frames)
			var stacks int
			for _, frame := range got {
				if strings.Contains(frame, "0x") || strings.HasSuffix(frame, ")") {
					t.Errorf("frame %q keeps argument words or a pc offset", frame)
				}
				if strings.HasPrefix(frame, "telephone.computer/shared/logging/traceback.captureStack ") &&
					strings.Contains(frame, "traceback_test.go:") {
					stacks++
				}
			}
			if form, holds := sink.FindSentinel(strings.Join(got, "\n")); holds {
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
