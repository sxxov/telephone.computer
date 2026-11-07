package replay

import (
	"fmt"

	"go.mau.fi/whatsmeow"
)

// Play hands a recording's whatsmeow events to handler, whatsmeow's interface for what consumes its events, one at a
// time and in recorded order, as the client's connection would have: each event line and each history chunk. A line
// of another kind is the result of a call the consumer made (a send, a Matrix result), which the player answers that
// call with once a connector runs over the replay; it is passed over here. Play stops at a withheld line, which holds
// no event, and, as whatsmeow does, at the first event the handler refuses, naming the line.
func Play(handler whatsmeow.EventHandlerWithSuccessStatus, entries []Entry) error {
	for _, entry := range entries {
		switch entry.Kind {
		case KindEvent, KindHistoryChunk:
		case KindWithheld:
			return fmt.Errorf("replay: line %d is withheld (%s): record the case again", entry.Seq, entry.Reason)
		default:
			continue
		}
		if !handler(entry.Decoded) {
			return fmt.Errorf("replay: line %d: the handler refused the %s", entry.Seq, entry.Type)
		}
	}
	return nil
}
