//go:build fakeconnector

package mobile

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"telephone.computer/connector-runtime/fakeconnector"
)

// The tests of this build pair many times and are not about the first replay's
// pacing; its own test below sets real pauses.
func init() {
	fakeconnector.ChunkGap, fakeconnector.ResendGap = time.Millisecond, time.Millisecond
}

type historySample struct {
	history fakeconnector.History
	chats   int
}

// The scripted source sends its first history as WhatsApp does: in chunks,
// newest chats first, each reporting its progress, one of them lost the first
// time and sent again. So the first run shows chats appearing while the import
// runs, a progress that rises to the end, and a lost chunk that is counted.
func TestFakeSourceSendsItsFirstHistoryInChunksWithProgressAndOneLostChunk(t *testing.T) {
	previousGap, previousResend := fakeconnector.ChunkGap, fakeconnector.ResendGap
	fakeconnector.ChunkGap, fakeconnector.ResendGap = 150*time.Millisecond, 400*time.Millisecond
	t.Cleanup(func() { fakeconnector.ChunkGap, fakeconnector.ResendGap = previousGap, previousResend })
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	if runtime.sourceHistory() == nil {
		t.Fatal("the scripted source reports no history to the checklist")
	}
	var mu sync.Mutex
	var samples []historySample
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			var chats int
			_ = runtime.readers.QueryRow(`SELECT count(*) FROM local_chat`).Scan(&chats)
			mu.Lock()
			samples = append(samples, historySample{history: fake.History(), chats: chats})
			mu.Unlock()
			select {
			case <-stop:
				return
			case <-time.After(5 * time.Millisecond):
			}
		}
	}()
	pairFake(t, runtime, fake)
	close(stop)
	<-done
	var early, lost bool
	var last int64
	for _, sample := range samples {
		if sample.history.Progress < last {
			t.Fatalf("progress went back from %d to %d", last, sample.history.Progress)
		}
		last = sample.history.Progress
		early = early || (sample.chats > 0 && sample.history.Progress < 100)
		lost = lost || (sample.history.Unavailable == 1 && sample.history.Progress < 100 && sample.history.Queued == 1)
	}
	if !early {
		t.Fatal("no chat appeared before the history was all sent")
	}
	if !lost {
		t.Fatal("the lost chunk was never seen waiting to be sent again")
	}
	final := fake.History()
	if final != (fakeconnector.History{Received: 5, Progress: 100, Unavailable: 1}) {
		t.Fatalf("history after the replay = %+v", final)
	}
}
