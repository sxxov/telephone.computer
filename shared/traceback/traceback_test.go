package traceback

import (
	"runtime/debug"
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
// frames on lines of their own; only the real one, the last, is read.
func TestFramesKeepTheRealTracebacksFunctionsAndLinesAlone(t *testing.T) {
	t.Parallel()
	forged := "\ngoroutine 1 [running]:\nmain." + logtest.Sentinel + "()\n\t" + logtest.Sentinel + ".go:1 +0x1\n"
	for name, tc := range map[string]struct {
		traceback []byte
		stacks    int // the frames of stack the traceback holds, each kept; none means the traceback gives no frames
	}{
		"a frame keeps its function and line, without argument words": {traceback: stack(logtest.Sentinel, 2), stacks: 3},
		"a traceback the panic value forges is ignored": {
			traceback: []byte("http: panic serving 10.0.0.1:5: " + forged + "\n" + string(stack("", 0))), stacks: 1,
		},
		"a message without a traceback gives no frames": {traceback: []byte(logtest.Sentinel)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			frames := Frames(tc.traceback)
			got := text(frames)
			var stacks int
			for _, frame := range got {
				if strings.Contains(frame, "0x") || strings.HasSuffix(frame, ")") {
					t.Errorf("frame %q keeps argument words or a pc offset", frame)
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
			if tc.stacks == 0 && frames != nil {
				t.Errorf("gave frames %q, want none", got)
			}
		})
	}
}
