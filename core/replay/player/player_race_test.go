package player_test

import (
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/whatsmeow/types"
	waLog "go.mau.fi/whatsmeow/util/log"

	"telephone.computer/core/harness/phone"
)

// authenticationWait bounds the wait, on the bubble's clock, for whatsmeow to log that it authenticated: a reworded
// line fails the test instead of hanging it.
const authenticationWait = time.Minute

// A socket that drops while whatsmeow handles <success> starts its reconnect loop beside the handler that resets the
// reconnect count; the race detector is the test's judge. whatsmeow offers no seam inside the handler but its logger,
// so the client pauses at the line logged just before the reset, and the socket drops while it waits.
func TestASocketDroppedDuringSuccessNeverRacesTheReconnectCount(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		client := server.LinkDeviceWithLID(user, types.NewADJID(user+"0", types.LIDDomain, 1))
		defer client.Disconnect()

		started, resume := make(chan struct{}), make(chan struct{})
		client.Log = authenticationPause{Logger: client.Log, started: started, resume: resume}
		retried := make(chan struct{})
		client.AutoReconnectHook = func(error) bool {
			close(retried)
			return false
		}
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		select {
		case <-started:
		case <-time.After(authenticationWait):
			t.Fatal("whatsmeow never logged that it authenticated; its log line changed")
		}
		server.SetOffline(true)
		// Resumed before the retry ends, the handler and the reconnect loop reach the count with nothing ordering them.
		close(resume)
		<-retried
		synctest.Wait()
	})
}

type authenticationPause struct {
	waLog.Logger
	started chan<- struct{}
	resume  <-chan struct{}
}

func (log authenticationPause) Infof(message string, args ...any) {
	if message == "Successfully authenticated" {
		close(log.started)
		<-log.resume
	}
	log.Logger.Infof(message, args...)
}
