//go:build fakeconnector

package fakeconnector

import (
	"context"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"
)

// The scripted source sends its history the way WhatsApp does (W1, C150): in
// chunks, one after another with pauses between them, newest chats first, each
// chunk reporting how far the history has come, and one chunk whose blob is
// lost the first time it is asked for and sent again a moment later. The chats
// of a chunk are made when it lands, so the first run shows chats appear while
// the import runs. A reconnect of a paired account replays at once: its chats
// are already there.

// History is what the scripted source has sent so far, in the terms of the
// real source's history tables: notifications queued, conversations received
// and not yet made into chats, the furthest progress (percent), and the chunks
// whose blob was lost.
type History struct {
	Queued, Received, Unbridged, Progress, Unavailable int64
}

// ChunkGap is the pause before each chunk of the first replay, and ResendGap
// how long the lost chunk takes to be sent again. A test sets them shorter.
var (
	ChunkGap  = 800 * time.Millisecond
	ResendGap = 2 * time.Second
)

// lostChunk is the chunk whose first blob is lost (the second of three).
const lostChunk = 1

// historyChunks groups the script's chats, newest first, into the chunks sent.
func historyChunks(chats int) [][]int {
	var chunks [][]int
	for from := 0; from < chats; from += 2 {
		group := []int{from}
		if from+1 < chats {
			group = append(group, from+1)
		}
		chunks = append(chunks, group)
	}
	return chunks
}

type historyState struct {
	mu      sync.Mutex
	history History
}

func (state *historyState) set(update func(*History)) {
	state.mu.Lock()
	defer state.mu.Unlock()
	update(&state.history)
}

// History is what the source has sent so far.
func (network *Network) History() History {
	network.history.mu.Lock()
	defer network.history.mu.Unlock()
	return network.history.history
}

// wait pauses for d, or until ctx ends.
func wait(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// chunkLands is chunk number of total arriving with its conversations: the
// notification queues, a lost blob is asked for again after ResendGap, and then
// the conversations are received and the progress rises.
func (network *Network) chunkLands(ctx context.Context, number, total, size int, gap, resend time.Duration) error {
	if err := wait(ctx, gap); err != nil {
		return err
	}
	network.history.set(func(history *History) { history.Queued++ })
	if number == lostChunk {
		network.history.set(func(history *History) { history.Unavailable++ })
		if err := wait(ctx, resend); err != nil {
			return err
		}
	}
	network.history.set(func(history *History) {
		history.Queued--
		history.Received += int64(size)
		history.Unbridged += int64(size)
		history.Progress = int64(100 * (number + 1) / total)
	})
	return nil
}

// chunkMade says the chunk's conversations are chats now.
func (network *Network) chunkMade(size int) {
	network.history.set(func(history *History) { history.Unbridged -= int64(size) })
}

// freshReplay reports whether this is the account's first replay: none of the
// script's chats exist yet.
func (source *client) freshReplay(ctx context.Context) bool {
	key := networkid.PortalKey{ID: script[0].id, Receiver: source.login.ID}
	portal, err := source.network.bridge.DB.Portal.GetByKey(ctx, key)
	return err == nil && portal == nil
}
