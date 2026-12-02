package whatsapp

// Owns may name its network: core/networks is where network-specific code lives.
func Owns(network string) bool { return network == "whatsapp" }

// Group may read its own address format.
func Group(jid string) bool { return len(jid) > 5 && jid[len(jid)-5:] == "@g.us" }
