package api

import (
	"bytes"
	"errors"
	"image"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/webp"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/lifecycle"
	"telephone.computer/core/networks/whatsapp"
)

// event is one call the core made on a Sink: an answer, or the end.
type event struct {
	answer []byte
	done   bool
	err    error
}

// sink is a Sink as the apps implement it, recording the core's calls in order.
type sink chan event

func (s sink) Receive(answer []byte) { s <- event{answer: answer} }
func (s sink) Finish(err error)      { s <- event{done: true, err: err} }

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

// encodeMessage panics rather than return an error: a generated message cannot fail to marshal.
func encodeMessage(m proto.Message) []byte {
	b, err := proto.Marshal(m)
	if err != nil {
		panic(err)
	}
	return b
}

// sinkCase asks the core one thing, as an app does, and names the calls the core must make on the Sink: at most one
// answer, then Finish once.
type sinkCase struct {
	subscribe bool
	method    string
	request   []byte
	answer    proto.Message // the first answer, or nil when Done comes first
	err       error         // Done's error, as errors.Is matches it
}

// Each case overwrites its request as soon as Call or Subscribe returns, because the platform frees it then (gomobile
// lends bytes), so the core must have read only its own copy.
func TestSinks(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]sinkCase{
		"a call answers, then ends": {
			method:  corev1.LifecycleServiceWakeProcedure,
			request: encodeMessage(&corev1.WakeRequest{Doorbell: "a doorbell"}),
			answer:  &corev1.WakeResponse{},
		},
		"an empty answer still reaches Next": {
			method:  corev1.LifecycleServiceForegroundProcedure,
			request: encodeMessage(&corev1.ForegroundRequest{}),
			answer:  &corev1.ForegroundResponse{},
		},
		"a call to a streaming method ends with the error": {
			method: corev1.ChatServiceObserveTimelineProcedure,
			err:    corev1.ErrUnknownProcedure,
		},
		"a subscription before Start ends with the error": {
			subscribe: true,
			method:    corev1.ChatServiceObserveTimelineProcedure,
			request:   encodeMessage(&corev1.ObserveTimelineRequest{ChatKey: "c", Limit: 50}),
			err:       lifecycle.ErrNotStarted,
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
				bound, s := NewCore(app.Host{}), make(sink, 4)
				if c.subscribe {
					bound.Subscribe(c.method, c.request, s)
				} else {
					bound.Call(c.method, c.request, s)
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

// The app sends Foreground at once, even while a Background it sent before has not reached the core, and each call
// runs on a goroutine of its own. Call counts each call before it returns, so that Background answers at once,
// whichever goroutine runs first, rather than keep its grace and disconnect the app in the foreground.
func TestABackgroundSentBeforeAForegroundNeverOutlastsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		bound := NewCore(app.Host{})
		call := func(method string, request proto.Message) sink {
			s := make(sink, 2)
			bound.Call(method, encodeMessage(request), s)
			return s
		}
		answered := func(name string, s sink) {
			if e, ok := s.await(); !ok || e.done {
				t.Fatalf("%s's first event %+v (%t); want its answer", name, e, ok)
			}
			if e, ok := s.await(); !ok || !e.done || e.err != nil {
				t.Fatalf("%s's second event %+v (%t); want Done(nil)", name, e, ok)
			}
		}
		answered("the first Foreground", call(corev1.LifecycleServiceForegroundProcedure, &corev1.ForegroundRequest{}))
		for range 20 {
			begin := time.Now()
			deadline := timestamppb.New(begin.Add(time.Minute))
			away := call(corev1.LifecycleServiceBackgroundProcedure, &corev1.BackgroundRequest{Deadline: deadline})
			back := call(corev1.LifecycleServiceForegroundProcedure, &corev1.ForegroundRequest{})
			answered("Background", away)
			answered("Foreground", back)
			if took := time.Since(begin); took != 0 {
				t.Fatalf("the Background sent first answered after %s; want at once", took)
			}
		}
	})
}

// A started core's subscription sends the first snapshot from its own copy of the request, and after the app cancels
// it ends once, with no error. Closing the core at the end ends core.sqlite's connection pools, and with them the
// bubble.
func TestASubscriptionEndsWithNoErrorWhenTheAppCancels(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	synctest.Test(t, func(t *testing.T) {
		bound, started := NewCore(app.Host{}), make(sink, 4)
		bound.Call(corev1.LifecycleServiceStartProcedure, encodeMessage(&corev1.StartRequest{DataDirectory: dir}), started)
		if e, ok := started.await(); !ok || e.done {
			t.Fatalf("Start's first event %+v (%t); want its answer", e, ok)
		}
		if e, ok := started.await(); !ok || !e.done || e.err != nil {
			t.Fatalf("Start's second event %+v (%t); want Done(nil)", e, ok)
		}
		t.Cleanup(func() {
			if err := bound.core.Close(); err != nil {
				t.Error(err)
			}
		})

		s := make(sink, 4)
		request := encodeMessage(&corev1.ObserveTimelineRequest{ChatKey: "c", Limit: 50})
		subscription := bound.Subscribe(corev1.ChatServiceObserveTimelineProcedure, request, s)
		for i := range request {
			request[i] = 0xff
		}
		var first corev1.ObserveTimelineResponse
		if e, ok := s.await(); !ok || e.done || proto.Unmarshal(e.answer, &first) != nil || !first.GetSnapshot() {
			t.Fatalf("first event %+v (%t); want the snapshot", e, ok)
		}
		subscription.Cancel()
		if e, ok := s.await(); !ok || !e.done || e.err != nil {
			t.Fatalf("event after Cancel %+v (%t); want Done(nil)", e, ok)
		}
		subscription.Cancel() // a second Cancel is harmless
		synctest.Wait()
		if len(s) != 0 {
			t.Fatalf("%d more events after Done", len(s))
		}
	})
}

// The core the apps bind links WhatsApp: once started, it offers mautrix-whatsapp's login flows, in its order, through
// the generic LoginFlows. Nothing connects until a flow starts.
func TestTheAppsCoreOffersWhatsAppsLoginFlows(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	synctest.Test(t, func(t *testing.T) {
		bound, started := NewCore(app.Host{}), make(sink, 4)
		bound.Call(corev1.LifecycleServiceStartProcedure, encodeMessage(&corev1.StartRequest{DataDirectory: dir}), started)
		if e, ok := started.await(); !ok || e.done {
			t.Fatalf("Start's first event %+v (%t); want its answer", e, ok)
		}
		if e, ok := started.await(); !ok || !e.done || e.err != nil {
			t.Fatalf("Start's second event %+v (%t); want Done(nil)", e, ok)
		}
		t.Cleanup(func() {
			// bridgev2's loops start in goroutines of their own; once each waits, Close can end them.
			synctest.Wait()
			if err := bound.core.Close(); err != nil {
				t.Error(err)
			}
		})

		s := make(sink, 4)
		bound.Call(corev1.AccountServiceLoginFlowsProcedure, encodeMessage(&corev1.LoginFlowsRequest{}), s)
		var flows corev1.LoginFlowsResponse
		if e, ok := s.await(); !ok || e.done || proto.Unmarshal(e.answer, &flows) != nil {
			t.Fatalf("LoginFlows' first event %+v (%t); want its answer", e, ok)
		}
		var names []string
		for _, flow := range flows.GetFlows() {
			names = append(names, flow.GetName())
		}
		var want []string
		for _, flow := range whatsapp.New().Connector.GetLoginFlows() {
			want = append(want, flow.Name)
		}
		if !slices.Equal(names, want) {
			t.Errorf("the core offers the login flows %q; want WhatsApp's, %q", names, want)
		}
	})
}

// The apps' core decodes WebP in Go: of the two WebP packages it links, the decoder image.Decode finds is
// golang.org/x/image/webp's, which mautrix-whatsapp registers, and go.mau.fi/webp's libwebp only encodes (proposal
// 0026). libwebp's own decoder would give an *image.RGBA.
func TestTheAppsCoreDecodesWebPInGo(t *testing.T) {
	t.Parallel()
	var encoded bytes.Buffer
	if err := webp.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 16, 16)), nil); err != nil {
		t.Fatal(err)
	}
	decoded, format, err := image.Decode(&encoded)
	if err != nil {
		t.Fatal(err)
	}
	switch decoded.(type) {
	case *image.YCbCr, *image.NYCbCrA:
	default:
		t.Errorf("image.Decode gave a %T; want Go's decoder's *image.YCbCr or *image.NYCbCrA", decoded)
	}
	if format != "webp" {
		t.Errorf("image.Decode named the format %q; want webp", format)
	}
}
