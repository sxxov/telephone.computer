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

// A map keyed by a network, or by one of its address formats, is the same branch written as a lookup.
var oneToOne = map[string]bool{"s.whatsapp.net": true, "lid": true} // want `branches on a network outside core/networks`

var labels = map[api.Network]string{api.Network_WHATSAPP: "chat"} // want `branches on a network outside core/networks`

func BadLookup(server string, c chat, seen map[string]bool, counts map[api.Network]int) bool {
	seen["g.us"] = true // want `branches on a network outside core/networks`
	if map[string]int{"whatsapp": 1}[c.network] > 0 { // want `branches on a network outside core/networks`
		return true
	}
	if counts[c.kind] > 0 { // want `branches on a network outside core/networks`
		return true
	}
	_, ok := seen["@lid"] // want `branches on a network outside core/networks`
	return ok || oneToOne[server] || labels[c.kind] != "" // want `branches on a network outside core/networks`
}

// A map typed by a type parameter is looked up as the map its constraint names.
func BadGenericLookup[M ~map[api.Network]int, S ~map[string]bool](counts M, seen S, c chat) bool {
	if counts[c.kind] > 0 { // want `branches on a network outside core/networks`
		return true
	}
	_ = M{api.Network_WHATSAPP: 1} // want `branches on a network outside core/networks`
	return seen["g.us"] // want `branches on a network outside core/networks`
}

// Words that are also servers key a map as words, a whole address keys one chat or person, and a network's name may
// be a map's value: data, not a branch.
var words = map[string]bool{"lid": true, "broadcast": true, "newsletter": true}

var people = map[string]string{"aisha@s.whatsapp.net": "Aisha"}

func GoodLookup(c chat, byLabel map[string]string) bool {
	names := map[string]string{"label": "whatsapp"}
	return words[c.networkLabel] || names["label"] == byLabel["chat"] || people["aisha@s.whatsapp.net"] != ""
}
