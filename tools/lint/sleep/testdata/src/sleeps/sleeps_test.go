package sleeps

import (
	"testing"
	"testing/synctest"
	"time"
)

func TestBad(t *testing.T) {
	time.Sleep(10 * time.Millisecond) // want `no sleeps in tests`
	<-time.After(time.Second)         // want `a bare receive from a timer is a sleep`
	<-time.Tick(time.Second)          // want `a bare receive from a timer is a sleep`
}

func TestGood(t *testing.T) {
	done := make(chan struct{})
	go close(done)
	select {
	case <-done:
	case <-time.After(time.Second): // a deadline on a real wait is not a sleep
		t.Fatal("timed out")
	}
}

// In a bubble, a sleep advances the fake clock, in its goroutines too.
func TestBubble(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		time.Sleep(time.Hour)
		<-time.After(time.Minute)
		go func() { time.Sleep(time.Second) }()
	})
	time.Sleep(time.Millisecond) // want `no sleeps in tests`
}

// Only the literal passed to synctest.Test counts as the bubble: a named function's sleep is reported wherever it runs.
func TestBubbleCallsAHelper(t *testing.T) {
	synctest.Test(t, wait)
}

func wait(t *testing.T) {
	time.Sleep(time.Second) // want `no sleeps in tests`
}
