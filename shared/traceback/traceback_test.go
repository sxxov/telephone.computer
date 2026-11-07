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

func TestFramesKeepFunctionsAndLinesWithoutArguments(t *testing.T) {
	t.Parallel()
	got := text(Frames(stack(logtest.Sentinel, 2)))
	var ours int
	for _, frame := range got {
		if strings.Contains(frame, "0x") || strings.HasSuffix(frame, ")") {
			t.Errorf("frame %q keeps argument words or a pc offset", frame)
		}
		if strings.HasPrefix(frame, "telephone.computer/shared/traceback.stack ") &&
			strings.Contains(frame, "traceback_test.go:") {
			ours++
		}
	}
	if ours != 3 {
		t.Errorf("found %d stack frames, want 3, in:\n%s", ours, strings.Join(got, "\n"))
	}
}

// net/http and the runtime print the panic's value before the stack, so a value can forge a traceback; only the real
// one, the last, is read.
func TestFramesIgnoreATracebackForgedByThePanicValue(t *testing.T) {
	t.Parallel()
	forged := "goroutine 1 [running]:\nmain." + logtest.Sentinel + "()\n\t" + logtest.Sentinel + ".go:1 +0x1\n"
	message := "http: panic serving 10.0.0.1:5: " + forged + "\n" + string(stack("", 0))
	got := text(Frames([]byte(message)))
	if form, holds := logtest.Holds(strings.Join(got, "\n")); len(got) == 0 || holds {
		t.Fatalf("frames %q hold the panic value's forgery (%s), or nothing", got, form)
	}
	if Frames([]byte(logtest.Sentinel)) != nil {
		t.Error("a message without a traceback gave frames")
	}
}
