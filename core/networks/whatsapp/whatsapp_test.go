package whatsapp_test

import (
	"reflect"
	"testing"
	"testing/synctest"

	"github.com/rs/zerolog"
	signal "go.mau.fi/libsignal/logger"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/networks/whatsapp/libsignal"
)

// Once the core has started over the WhatsApp network, libsignal logs to the core's logger, never its own default,
// which prints every line to stdout: the network's connector sets it up as its bridge is built, before any account
// exists. The test takes libsignal's process-wide logger, so it runs alone, and puts it back before it ends.
func TestOnceTheCoreStartsLibsignalLogsToTheCore(t *testing.T) {
	before := signal.Logger
	t.Cleanup(func() { signal.Logger = before })
	libsignal.RouteLogger(zerolog.Nop())
	ours := reflect.TypeOf(signal.Logger)
	signal.Logger = nil
	synctest.Test(t, func(t *testing.T) {
		c := core.New(nil, nil, whatsapp.New())
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			// bridgev2's loops start in goroutines of their own; once each waits, Close can end them.
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		if reflect.TypeOf(signal.Logger) != ours {
			t.Errorf("libsignal logs to %T after Start; want libsignal's logger", signal.Logger)
		}
	})
}
