// Package connector is a stub of mautrix-whatsapp's connector: the client a tap is handed, and its MSend and MSave.
package connector

type WhatsAppClient struct{}

// MSend sends a "w:stats" IQ through whatsmeow's DangerousInternals.
func (wa *WhatsAppClient) MSend(data []byte) {}

// MSave stores the tap's data in the account's metadata.
func (wa *WhatsAppClient) MSave(data []byte) {}

// Disconnect is any other method.
func (wa *WhatsAppClient) Disconnect() {}

// MWAClient is the interface a NewMC tap is handed (unexported upstream).
type MWAClient = interface {
	MSend(data []byte)
	MSave(data []byte)
}

var NewMC func(MWAClient)
