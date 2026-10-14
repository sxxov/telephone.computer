//go:build !fakeconnector

package mobile

import (
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/connector-runtime/localmatrix"
)

// Release builds open only the real sources. The scripted source of
// end-to-end builds (fakeconnector, M5) is compiled only under its build
// tag, which release builds never set (AP-09).

func endToEndSource() bridgev2.NetworkConnector {
	return nil
}

func (runtime *Runtime) dispatchSend(connectionID, generation string, chat chatRef, commandID, text string, replyTo *sourceRef) (localmatrix.SendView, error) {
	return runtime.sendLocal(connectionID, generation, chat, commandID, text, replyTo)
}
