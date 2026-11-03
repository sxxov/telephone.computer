package sync

import (
	"strings"

	"telephone.computer/shared/gen/api"
)

type chat struct {
	network      string
	kind         api.Network
	canEdit      bool
	networkLabel string
}

func Bad(c chat) bool {
	if c.network == "whatsapp" { // want `branches on a network outside core/networks`
		return true
	}
	if "Instagram" != c.network { // want `branches on a network outside core/networks`
		return true
	}
	if c.kind == api.Network_WHATSAPP { // want `branches on a network outside core/networks`
		return true
	}
	switch c.kind { // want `branches on a network outside core/networks`
	case api.Network_UNSPECIFIED:
	}
	switch c.network {
	case "telegram", "chat": // want `branches on a network outside core/networks`
	}
	return strings.EqualFold(c.network, "Signal") // want `branches on a network outside core/networks`
}

// Address formats name one network, and one kind of its chats, as surely as its name does.
func BadAddress(id, server string) bool {
	if strings.HasSuffix(id, "@g.us") { // want `branches on a network outside core/networks`
		return true
	}
	if server == "s.whatsapp.net" || server == "g.us" { // want `branches on a network` `branches on a network`
		return true
	}
	return id == "status@broadcast" || strings.HasSuffix(id, "@lid") // want `branches on a network` `branches on a network`
}

func Good(c chat) string {
	if c.canEdit { // capabilities decide
		return c.networkLabel // passing a name through as data is fine
	}
	if c.network == "" || c.networkLabel == "chat" {
		return "none"
	}
	if c.networkLabel == "broadcast" || c.networkLabel == "lid" || strings.Contains(c.networkLabel, "@") {
		return "words and an @ alone name no network"
	}
	return c.kind.String()
}
