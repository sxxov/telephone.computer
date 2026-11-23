package replay

// servers may name WhatsApp's address formats: core/replay records and scrubs the protocol libraries' own types.
var servers = map[string]bool{"s.whatsapp.net": true, "g.us": true}

// JID may read them, by lookup or by comparison.
func JID(server string) bool { return servers[server] || server == "lid@s.whatsapp.net" }
