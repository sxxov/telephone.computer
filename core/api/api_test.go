package api_test

import (
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"

	"telephone.computer/core/api"
	corev1 "telephone.computer/core/api/gen/core/v1"
)

// host answers no platform host method: the core calls none yet.
type host struct{}

func (host) Call(method string, _ []byte) ([]byte, error) {
	return nil, errors.New("no platform host method " + method)
}

// event is one call the core made on a Sink: an answer, or the end.
type event struct {
	answer []byte
	done   bool
	err    error
}

// sink is a Sink as the apps implement it, recording the core's calls in order.
type sink chan event

func (s sink) Next(answer []byte) { s <- event{answer: answer} }
func (s sink) Done(err error)     { s <- event{done: true, err: err} }

// await returns the sink's next event, or false when none comes. In a synctest bubble the deadline passes as soon as
// every goroutine waits, so a core that never answers fails the test at once.
func (s sink) await() (event, bool) {
	select {
	case e := <-s:
		return e, true
	case <-time.After(time.Minute):
		return event{}, false
	}
}

// encode marshals a generated message, which cannot fail.
func encode(m proto.Message) []byte {
	b, err := proto.Marshal(m)
	if err != nil {
		panic(err)
	}
	return b
}

// sinkCase asks the core one thing, as an app does, and names the calls the core must make on the Sink: at most one
// answer, then Done once.
type sinkCase struct {
	subscribe bool
	method    string
	request   []byte
	answer    proto.Message // the first answer, or nil when Done comes first
	cancel    bool          // the app cancels once the answer arrives
	err       error         // Done's error, as errors.Is matches it
}

// Each case overwrites its request as soon as Call or Subscribe returns, because the platform frees it then (gomobile
// lends bytes), so the core must have read only its own copy.
func TestSinks(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]sinkCase{
		"a call answers, then ends": {
			method:  corev1.LifecycleServiceWakeProcedure,
			request: encode(&corev1.WakeRequest{Reason: corev1.WakeReason_WAKE_REASON_PUSH}),
			answer:  &corev1.WakeResponse{},
		},
		"an empty answer still reaches Next": {
			method:  corev1.LifecycleServiceStartProcedure,
			request: encode(&corev1.StartRequest{}),
			answer:  &corev1.StartResponse{},
		},
		"a call to a streaming method ends with the error": {
			method: corev1.ChatServiceObserveTimelineProcedure,
			err:    corev1.ErrUnknownProcedure,
		},
		"a subscription sends the first snapshot, then ends when the app cancels": {
			subscribe: true,
			method:    corev1.ChatServiceObserveTimelineProcedure,
			request:   encode(&corev1.ObserveTimelineRequest{ChatKey: "c", Limit: 50}),
			answer:    &corev1.ObserveTimelineResponse{Snapshot: true},
			cancel:    true,
		},
		"a subscription to a unary method ends with the error": {
			subscribe: true,
			method:    corev1.LifecycleServiceStartProcedure,
			err:       corev1.ErrUnknownProcedure,
		},
		"a subscription to an unknown method ends with the error": {
			subscribe: true,
			method:    "/core.v1.ChatService/Nothing",
			err:       corev1.ErrUnknownProcedure,
		},
		"a subscription whose request does not decode ends with the error": {
			subscribe: true,
			method:    corev1.ChatServiceObserveTimelineProcedure,
			request:   []byte{0xff},
			err:       proto.Error,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				core, s := api.NewCore(host{}), make(sink, 4)
				var subscription *api.Subscription
				if c.subscribe {
					subscription = core.Subscribe(c.method, c.request, s)
				} else {
					core.Call(c.method, c.request, s)
				}
				for i := range c.request {
					c.request[i] = 0xff // bytes that never decode, as freed memory may hold
				}
				if c.answer != nil {
					e, ok := s.await()
					got := c.answer.ProtoReflect().New().Interface()
					if !ok || e.done || proto.Unmarshal(e.answer, got) != nil || !proto.Equal(got, c.answer) {
						t.Fatalf("first event %+v (%t); want the answer %v", e, ok, c.answer)
					}
				}
				if c.cancel {
					subscription.Cancel()
				}
				if e, ok := s.await(); !ok || !e.done || !errors.Is(e.err, c.err) {
					t.Fatalf("event %+v (%t); want Done(%v)", e, ok, c.err)
				}
				synctest.Wait()
				if len(s) != 0 {
					t.Fatalf("%d more events after Done", len(s))
				}
			})
		})
	}
}
