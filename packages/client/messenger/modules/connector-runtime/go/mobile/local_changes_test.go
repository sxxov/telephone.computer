package mobile

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

type localChangeIdentity struct {
	network      string
	connectionID string
	generation   string
}

type blockingLocalChangeSink struct {
	entered        chan localChangeIdentity
	release        chan struct{}
	blockRemaining int
}

func (sink *blockingLocalChangeSink) OnLocalChange(network, connectionID, generation string) {
	sink.entered <- localChangeIdentity{
		network:      network,
		connectionID: connectionID,
		generation:   generation,
	}
	if sink.blockRemaining > 0 {
		sink.blockRemaining--
		<-sink.release
	}
}

func requireContentFreeIdentity(t *testing.T, identity localChangeIdentity) {
	t.Helper()
	if identity.network != "facebook_messenger" || identity.connectionID == "" || identity.generation == "" {
		t.Fatalf("unexpected local change identity: %+v", identity)
	}
}

func TestRuntimeLocalChangesCoalesceAndStopBeforeCloseComplete(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connector.db")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("facebook_messenger", path)
	if err != nil {
		t.Fatal(err)
	}
	sink := &blockingLocalChangeSink{
		entered:        make(chan localChangeIdentity, 8),
		release:        make(chan struct{}, 2),
		blockRemaining: 2,
	}
	defer func() {
		sink.release <- struct{}{}
		sink.release <- struct{}{}
		_ = runtime.Close()
	}()

	runtime.SetLocalChangeSink(sink)
	select {
	case identity := <-sink.entered:
		requireContentFreeIdentity(t, identity)
	case <-time.After(time.Second):
		t.Fatal("initial local-change delivery did not arrive")
	}
	runtime.signalLocalChange()
	runtime.signalLocalChange()
	runtime.signalLocalChange()
	sink.release <- struct{}{}
	select {
	case identity := <-sink.entered:
		requireContentFreeIdentity(t, identity)
	case <-time.After(time.Second):
		t.Fatal("coalesced local-change delivery did not arrive")
	}

	closeReturned := make(chan error, 1)
	go func() { closeReturned <- runtime.Close() }()
	select {
	case <-runtime.changes.stop:
	case <-time.After(time.Second):
		t.Fatal("Close did not stop local-change delivery")
	}
	if runtime.CloseComplete() {
		t.Fatal("Close completed while a sink callback was still in flight")
	}
	sink.release <- struct{}{}
	select {
	case <-runtime.closeDone:
	case <-time.After(6 * time.Second):
		t.Fatal("Close did not drain the local-change callback")
	}
	if !runtime.CloseComplete() {
		t.Fatal("CloseComplete stayed false after the finalizer drained")
	}
	select {
	case err := <-closeReturned:
		if err != nil {
			t.Fatalf("Close after callback drain: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Close did not return after CloseComplete")
	}

	runtime.signalLocalChange()
	select {
	case identity := <-sink.entered:
		t.Fatalf("local-change callback ran after CloseComplete: %q", identity)
	case <-time.After(25 * time.Millisecond):
	}
	select {
	case identity := <-sink.entered:
		t.Fatalf("unexpected additional local-change callback: %q", identity)
	default:
	}
}
