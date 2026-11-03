package sleeps

import (
	"testing"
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
