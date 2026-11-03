// Package whatsmeow is a stub of the protocol client's shape.
package whatsmeow

type Client struct{}

type DangerousInternalClient struct{}

func (cli *Client) DangerousInternals() *DangerousInternalClient { return nil }
func (cli *Client) IsConnected() bool                            { return false }
