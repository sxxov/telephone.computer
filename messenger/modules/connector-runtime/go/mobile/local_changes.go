package mobile

import "sync"

// LocalChangeSink receives a content-free dirty hint. Local SQL remains authoritative.
type LocalChangeSink interface {
	OnLocalChange(network, connectionID, generation string)
}

type localChanges struct {
	mu     sync.Mutex
	sink   LocalChangeSink
	dirty  chan struct{}
	stop   chan struct{}
	done   chan struct{}
	closed bool
}

func (runtime *Runtime) startLocalChanges() {
	runtime.changes = &localChanges{dirty: make(chan struct{}, 1), stop: make(chan struct{}), done: make(chan struct{})}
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
				changes.mu.Unlock()
				if !closed && sink != nil {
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

func (runtime *Runtime) stopLocalChanges() {
	if runtime.changes == nil {
		return
	}
	runtime.changes.mu.Lock()
	if !runtime.changes.closed {
		runtime.changes.closed = true
		runtime.changes.sink = nil
		close(runtime.changes.stop)
	}
	runtime.changes.mu.Unlock()
	<-runtime.changes.done
}
