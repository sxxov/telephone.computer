//go:build !fakeconnector

package mobile

import (
	"context"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// Release builds open only the real sources. The scripted source of
// end-to-end builds (fakeconnector, M5) is compiled only under its build
// tag, which release builds never set (AP-09).

func endToEndSource() bridgev2.NetworkConnector {
	return nil
}

func (runtime *Runtime) dispatchSend(connectionID, generation string, chat chatRef, command localmatrix.SendCommand, file *outgoingFile, replyTo *sourceRef) (localmatrix.SendView, error) {
	return runtime.sendLocal(connectionID, generation, chat, command, file, replyTo)
}

// wakeSource lets a push pass wait for the real source: connecting already
// fetches what it queued, so the pass waits for its offline sync.
func (runtime *Runtime) wakeSource(ctx context.Context) <-chan struct{} {
	return runtime.sourceCaughtUp(ctx)
}

// holdActionAccount registers a WhatsApp account's operation for a source
// action: release builds have only the real client to capture.
func (runtime *Runtime) holdActionAccount(connectionID, generation, accountID string, cancel context.CancelFunc, target *actionTarget) (func(), error) {
	return runtime.holdWhatsAppAccount(connectionID, generation, accountID, cancel, target)
}

// scriptedHistory: release builds have no scripted source.
func (runtime *Runtime) scriptedHistory() func(context.Context) (devicesync.SourceHistory, error) {
	return nil
}
