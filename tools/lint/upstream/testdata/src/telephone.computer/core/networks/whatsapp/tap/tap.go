// Package tap calls the connector's stats hooks, which core/networks may import but never call.
package tap

import "go.mau.fi/mautrix-whatsapp/pkg/connector"

func Report(wa *connector.WhatsAppClient, client connector.MWAClient) {
	wa.MSend(nil)     // want `MSend sends "w:stats" IQs through DangerousInternals`
	client.MSend(nil) // want `MSend sends "w:stats" IQs through DangerousInternals`
	wa.MSave(nil)     // want `MSave is the connector's stats hook`
	send := wa.MSend  // want `MSend sends "w:stats" IQs through DangerousInternals`
	send(nil)
	wa.Disconnect()
}

// MSend of our own is not the connector's.
type fake struct{}

func (fake) MSend([]byte) {}

func Own() { fake{}.MSend(nil) }
