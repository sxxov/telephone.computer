package phone

import "go.mau.fi/whatsmeow" // the fake of WhatsApp's servers speaks WhatsApp's protocol to whatsmeow

func Connected(cli *whatsmeow.Client) bool { return cli.IsConnected() }
