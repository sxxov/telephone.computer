// Command server links a GPL-3.0 module through a helper: the check must see through the helper.
package main

import (
	"example.com/helper"
	"maunium.net/go/mautrix/event"
)

func main() { println(helper.Name, event.Name) }
