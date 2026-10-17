package mobile

import (
	"errors"
	"slices"
	"strconv"
	"sync"

	"telephone.computer/connector-runtime/localmatrix"
)

// LocalChangeSink receives content-free hints. Local SQL remains
// authoritative. When the native module delivers a local change hint, it
// takes the coalesced change with TakeLocalChange. OnNativeEvent delivers
// one generated bridge event (`onSyncStatusChange`, `onMetaLoginStep`) as
// its name and encoded payload, which the module emits unchanged.
type LocalChangeSink interface {
	OnLocalChange(network, connectionID, generation string)
	OnNativeEvent(name, payload string)
}

type localChanges struct {
	mu     sync.Mutex
	sink   LocalChangeSink
	dirty  chan struct{}
	stop   chan struct{}
	done   chan struct{}
	closed bool
	// chats holds each changed chat's highest observation sequence (zero when
	// the change had none) until a TakeLocalChange names it.
	chats map[string]int64
	// events holds the latest payload of each pending event, by name and key.
	events map[[2]string]string
}

func (runtime *Runtime) startLocalChanges() {
	runtime.changes = &localChanges{
		dirty: make(chan struct{}, 1), stop: make(chan struct{}), done: make(chan struct{}),
		chats: make(map[string]int64), events: make(map[[2]string]string),
	}
	changes := runtime.changes
	go func() {
		defer close(changes.done)
		for {
			select {
			case <-changes.stop:
				return
			case <-changes.dirty:
				changes.mu.Lock()
				sink := changes.sink
				closed := changes.closed
				events := changes.events
				changes.events = make(map[[2]string]string)
				changes.mu.Unlock()
				if !closed && sink != nil {
					for key, payload := range events {
						sink.OnNativeEvent(key[0], payload)
					}
					sink.OnLocalChange(runtime.network, runtime.connectionID, runtime.generation)
				}
			}
		}
	}()
}

// Native slots install once when active and remove before retiring ownership.
func (runtime *Runtime) SetLocalChangeSink(sink LocalChangeSink) {
	if runtime.changes == nil {
		return
	}
	runtime.changes.mu.Lock()
	if !runtime.changes.closed {
		runtime.changes.sink = sink
	}
	runtime.changes.mu.Unlock()
	if sink != nil {
		runtime.signalLocalChange()
	}
}

// recordLocalChange coalesces one committed write per chat, then wakes the
// sink and the sync service.
func (runtime *Runtime) recordLocalChange(change localmatrix.LocalChange) {
	if runtime.changes == nil {
		return
	}
	runtime.notifySync(change.ChatKey)
	runtime.pushWatch.signal()
	if change.ChatKey != "" {
		runtime.changes.mu.Lock()
		if !runtime.changes.closed && change.Sequence >= runtime.changes.chats[change.ChatKey] {
			runtime.changes.chats[change.ChatKey] = change.Sequence
		}
		runtime.changes.mu.Unlock()
	}
	runtime.signalLocalChange()
}

// emitEvent queues one generated bridge event for the sink, coalesced per
// name and key: an attempt id for onMetaLoginStep, a media handle for
// onMediaChange, a fact id for onSetupStatusChange, none for onSyncStatusChange.
func (runtime *Runtime) emitEvent(name, key string) {
	if runtime.changes == nil {
		return
	}
	var payload string
	var err error
	switch name {
	case "onSyncStatusChange":
		payload, err = encodeSyncStatusChange(syncStatusChange{Network: runtime.network,
			ConnectionID: runtime.connectionID, Generation: runtime.generation})
	case "onSetupStatusChange":
		payload, err = encodeSetupStatusChange(setupStatusChange{Network: runtime.network,
			ConnectionID: runtime.connectionID, Generation: runtime.generation, Facts: []string{key}})
	case "onMetaLoginStep":
		payload, err = encodeMetaLoginStepChange(metaLoginStepChange{Network: runtime.network,
			ConnectionID: runtime.connectionID, Generation: runtime.generation, AttemptID: key})
	case "onMediaChange":
		payload, err = encodeMediaChange(mediaChange{Network: runtime.network,
			ConnectionID: runtime.connectionID, Generation: runtime.generation, Handle: key})
	default:
		return
	}
	if err != nil {
		return
	}
	runtime.changes.mu.Lock()
	if !runtime.changes.closed {
		runtime.changes.events[[2]string{name, key}] = payload
	}
	runtime.changes.mu.Unlock()
	runtime.signalLocalChange()
}

func (runtime *Runtime) signalLocalChange() {
	if runtime.changes == nil {
		return
	}
	select {
	case <-runtime.changes.stop:
		return
	default:
	}
	select {
	case runtime.changes.dirty <- struct{}{}:
	default:
	}
}

// TakeLocalChange returns the chats changed since the last take, at most
// nativeChangeChatKeysMax of them, as one onReadModelChange payload, or ""
// when none changed. Chats left over wake the sink again.
func (runtime *Runtime) TakeLocalChange(connectionID, generation string) (string, error) {
	if runtime.changes == nil || connectionID != runtime.connectionID || generation != runtime.generation {
		return "", errors.New("stale or foreign local connector handle")
	}
	changes := runtime.changes
	changes.mu.Lock()
	if changes.closed {
		changes.mu.Unlock()
		return "", errors.New("stale or foreign local connector handle")
	}
	keys := make([]string, 0, len(changes.chats))
	for key := range changes.chats {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	keys = keys[:min(len(keys), nativeChangeChatKeysMax)]
	var highest int64
	for _, key := range keys {
		highest = max(highest, changes.chats[key])
		delete(changes.chats, key)
	}
	remaining := len(changes.chats)
	changes.mu.Unlock()
	if remaining > 0 {
		runtime.signalLocalChange()
	}
	if len(keys) == 0 {
		return "", nil
	}
	payload := localChange{Network: runtime.network, ConnectionID: runtime.connectionID, Generation: runtime.generation, ChatKeys: keys}
	if highest > 0 {
		sequence := strconv.FormatInt(highest, 10)
		payload.MaxSequence = &sequence
	}
	return encodeLocalChange(payload)
}

func (runtime *Runtime) stopLocalChanges() {
	if runtime.changes == nil {
		return
	}
	runtime.changes.mu.Lock()
	if !runtime.changes.closed {
		runtime.changes.closed = true
		runtime.changes.sink = nil
		clear(runtime.changes.chats)
		close(runtime.changes.stop)
	}
	runtime.changes.mu.Unlock()
	<-runtime.changes.done
}
