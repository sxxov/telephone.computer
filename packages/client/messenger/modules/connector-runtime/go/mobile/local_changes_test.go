package mobile

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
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

func (sink *blockingLocalChangeSink) OnNativeEvent(name, payload string) {}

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

type hintSink struct {
	hints chan localChangeIdentity
}

func (sink *hintSink) OnNativeEvent(name, payload string) {}

func (sink *hintSink) OnLocalChange(network, connectionID, generation string) {
	sink.hints <- localChangeIdentity{network: network, connectionID: connectionID, generation: generation}
}

func takeChange(t *testing.T, runtime *Runtime) (localChange, bool) {
	t.Helper()
	encoded, err := runtime.TakeLocalChange(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatal(err)
	}
	if encoded == "" {
		return localChange{}, false
	}
	var change localChange
	if err := json.Unmarshal([]byte(encoded), &change); err != nil || !validateLocalChange(change) {
		t.Fatalf("invalid change payload %s: %v", encoded, err)
	}
	return change, true
}

func TestLocalChangesCarryTheChangedChatKeysCoalescedPerChat(t *testing.T) {
	runtime := openReadModelRuntime(t, "facebook_messenger")
	sink := &hintSink{hints: make(chan localChangeIdentity, 64)}
	runtime.SetLocalChangeSink(sink)
	if change, ok := takeChange(t, runtime); ok {
		t.Fatalf("a fresh runtime reported changed chats: %+v", change)
	}
	saveReadModelMessage(t, runtime, "thread-a", "a1", "one", 0)
	saveReadModelMessage(t, runtime, "thread-b", "b1", "two", 1)
	saveReadModelMessage(t, runtime, "thread-a", "a2", "three", 2)
	select {
	case hint := <-sink.hints:
		requireContentFreeIdentity(t, hint)
	case <-time.After(time.Second):
		t.Fatal("the sink was not woken")
	}
	change, ok := takeChange(t, runtime)
	want := []string{localmatrix.ChatKey("facebook_messenger", "account", "thread-a"), localmatrix.ChatKey("facebook_messenger", "account", "thread-b")}
	slices.Sort(want)
	if !ok || !slices.Equal(change.ChatKeys, want) || change.MaxSequence == nil || *change.MaxSequence != "3" ||
		change.Network != "facebook_messenger" || change.ConnectionID != runtime.connectionID || change.Generation != runtime.generation {
		t.Fatalf("change %+v, want chats %v at sequence 3", change, want)
	}
	if again, ok := takeChange(t, runtime); ok {
		t.Fatalf("a taken change was reported twice: %+v", again)
	}
	if _, err := runtime.TakeLocalChange(runtime.connectionID, "stale"); err == nil {
		t.Fatal("a stale handle took local changes")
	}
}

func TestLocalChangesSplitManyChatsAcrossBoundedEvents(t *testing.T) {
	runtime := openReadModelRuntime(t, "instagram")
	for index := range nativeChangeChatKeysMax + 5 {
		runtime.recordLocalChange(localmatrix.LocalChange{ChatKey: fmt.Sprintf("%064x", index), Sequence: int64(index + 1)})
	}
	runtime.recordLocalChange(localmatrix.LocalChange{ChatKey: fmt.Sprintf("%064x", 0)})
	first, ok := takeChange(t, runtime)
	if !ok || len(first.ChatKeys) != nativeChangeChatKeysMax || first.MaxSequence == nil || *first.MaxSequence != strconv.Itoa(nativeChangeChatKeysMax) {
		t.Fatalf("first bounded change: %d chats, sequence %v", len(first.ChatKeys), first.MaxSequence)
	}
	sink := &hintSink{hints: make(chan localChangeIdentity, 4)}
	runtime.SetLocalChangeSink(sink)
	select {
	case <-sink.hints:
	case <-time.After(time.Second):
		t.Fatal("leftover chats did not wake the sink")
	}
	second, ok := takeChange(t, runtime)
	if !ok || len(second.ChatKeys) != 5 || slices.Contains(second.ChatKeys, first.ChatKeys[0]) {
		t.Fatalf("second change: %+v", second)
	}
	if _, ok := takeChange(t, runtime); ok {
		t.Fatal("changes remained after both takes")
	}
}
