// Package api binds the core into the apps (RFC §5.5). gomobile binds this package, and only this package, into
// Core.xcframework and core.aar, so every exported name here is a gomobile type: the Swift and Kotlin CoreTransport
// adapters call Core.Call and Core.Subscribe, and the app answers PlatformHost.
//
// A replay build (proposal 0045), an app's journey build, puts the replay account under its core (replay.go); every
// other build puts nothing there (replay_other.go). The bound API is the same in both, so the apps' code is too.
//
// A call is a procedure name, as the generated dispatcher spells it ("/core.v1.LifecycleService/Start"), and the
// request's protobuf bytes. Every type comes from schema/core, so this package does not change when the API grows.
//
// Answers reach a Sink, never a return value (RFC §5.5): gomobile passes an empty answer as nil, which Swift reads as
// a failure, and Call and Subscribe return at once, so no app thread waits on the core.
//
// gomobile lends bytes and never copies them: each side reads what the other passed only until that call returns. So
// Call and Subscribe copy the request before they return, and a Swift sink or host copies what it keeps (JNI hands
// Kotlin copies).
package api

import (
	"bytes"
	"context"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/direct"
)

// Core is the process's one core (RFC §5.1). The app creates it at process start, in App.init or
// Application.onCreate, and keeps it for the process's life; a screen never creates one.
//
// Core's methods, and Subscription's Cancel, are safe to call from any thread, concurrently: neither app confines them
// to the main thread or orders them, beyond awaiting a lifecycle call's answer before making the next (RFC §5.6).
type Core struct {
	core        *core.Core
	closeReplay func()
}

// PlatformHost answers the core's calls to the app (RFC §5.5): the methods of schema/core's PlatformHostService, such
// as the keychain's. Like Core.Call, a method is a procedure name and protobuf bytes; the app's generated PlatformHost
// dispatcher (answer) decodes them and encodes its answer. The core calls it from any goroutine, and it may block.
type PlatformHost interface {
	Call(method string, request []byte) ([]byte, error)
}

// Sink receives a method's answers. An empty answer arrives as nil in Swift and null in Kotlin.
type Sink interface {
	// Receive takes one encoded answer. The core calls it in order, from one goroutine at a time, and the next answer
	// waits until it returns.
	Receive(answer []byte)
	// Finish ends the method, once, after its last answer: with the error that ended it, or nil when the method returned
	// or the app canceled it.
	Finish(err error)
}

// Subscription is a running streaming method.
type Subscription struct {
	cancel context.CancelFunc
}

// NewCore creates the process's core, which calls host through the generated PlatformHostService client, our server
// with no proxy (shared/direct), and WhatsApp as its network (proposal 0026).
func NewCore(host PlatformHost) *Core {
	network := whatsapp.New()
	c := core.New(corev1.NewPlatformHostServiceClient(host.Call), direct.NewTransport(), network)
	return &Core{core: c, closeReplay: installReplay(c, network)}
}

// close closes the core, then what installReplay installed, as a test does once it is done; the app keeps its core for
// the process's life.
func (c *Core) close() error {
	err := c.core.Close()
	c.closeReplay()
	return err
}

// Call starts a unary method and returns at once. Its answer reaches sink.Receive, then sink.Finish(nil); a failure
// reaches sink.Finish alone. Nothing cancels it: a command runs to its end, whether or not the screen that sent it
// remains. The core counts the call before Call returns, so the order the app sends lifecycle calls in decides how they
// meet, not the order their goroutines run in.
func (c *Core) Call(method string, request []byte, sink Sink) {
	request = bytes.Clone(request)
	ctx := c.core.TrackLifecycleCall(context.Background(), method)
	go func() {
		answer, err := corev1.Call(ctx, &c.core.Services, method, request)
		if err == nil {
			sink.Receive(answer)
		}
		sink.Finish(err)
	}()
}

// Subscribe starts a streaming method and returns at once. Its answers reach sink.Receive until it ends or Cancel stops
// it, and then sink.Finish; a procedure that is not a streaming method, or a request that does not decode, ends it with
// an error.
func (c *Core) Subscribe(method string, request []byte, sink Sink) *Subscription {
	request = bytes.Clone(request)
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		err := corev1.Subscribe(ctx, &c.core.Services, method, request, func(answer []byte) error {
			sink.Receive(answer)
			return nil
		})
		if ctx.Err() != nil {
			err = nil // the app canceled it, and stopped listening
		}
		cancel()
		sink.Finish(err)
	}()
	return &Subscription{cancel: cancel}
}

// Cancel stops the subscription. An answer already on its way may still reach Receive, and Finish follows.
func (s *Subscription) Cancel() {
	s.cancel()
}
