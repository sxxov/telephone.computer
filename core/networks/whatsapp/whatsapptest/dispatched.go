package whatsapptest

import (
	"cmp"
	"fmt"
	"reflect"
	"slices"
	"testing/synctest"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// unread is how many dispatched events a watch holds before its test takes them: more than any case dispatches,
// because a full channel would block whatsmeow's dispatch.
const unread = 1024

// waitFor is how long, in the bubble's fake time, an event that waits on the client's own timers may take: a
// keepalive's longest interval and its deadline, longer than any reconnect's first back-off.
var waitFor = whatsmeow.KeepAliveIntervalMax + whatsmeow.KeepAliveResponseDeadline

// Dispatched is what one whatsmeow client dispatches, in order, for a replay that takes a recorded line's event at a
// time, inside a synctest bubble. The replay serves each line only once the client has dispatched the last line's
// event and the bubble has settled; fake time runs only while the client must wait out a reconnect or a keepalive.
type Dispatched struct {
	seen    chan any
	pending []any // dispatched, not yet taken
}

// Watch watches what client dispatches from now on. A handler added after another sees each event as that one left
// it: mautrix-whatsapp's connector adds its own first, and fills a PN sender's or chat's LID in place.
func Watch(client *whatsmeow.Client) *Dispatched {
	watch := &Dispatched{seen: make(chan any, unread)}
	client.AddEventHandler(func(event any) { watch.seen <- event })
	return watch
}

// Take waits for the bubble to settle and takes the first dispatched event of recorded's type, or fails, naming what
// did not come. Events whatsmeow dispatches from goroutines of their own (a push name, a disconnect, a keepalive
// timeout) are taken in the recording's order, whichever came first. Only a Connected or a KeepAliveTimeout lets fake
// time run for its event, up to waitFor.
func (d *Dispatched) Take(recorded any) (any, error) {
	d.settle()
	want := reflect.TypeOf(recorded)
	for {
		for i, event := range d.pending {
			if reflect.TypeOf(event) == want {
				d.pending = slices.Delete(d.pending, i, i+1)
				return event, nil
			}
		}
		switch recorded.(type) {
		case *events.Connected, *events.KeepAliveTimeout:
		default:
			return nil, fmt.Errorf("the client dispatched no %T, only %s", recorded, d.kinds())
		}
		select {
		case event := <-d.seen:
			d.pending = append(d.pending, event)
		case <-time.After(waitFor):
			return nil, fmt.Errorf("the client dispatched no %T in %s", recorded, waitFor)
		}
	}
}

// Rest is every event dispatched once the bubble settles that no Take has taken.
func (d *Dispatched) Rest() []any {
	d.settle()
	return d.pending
}

// kinds names the type of each event dispatched and not yet taken, never its content.
func (d *Dispatched) kinds() string {
	kinds := make([]string, len(d.pending))
	for i, event := range d.pending {
		kinds[i] = fmt.Sprintf("%T", event)
	}
	return fmt.Sprint(kinds)
}

func (d *Dispatched) settle() {
	synctest.Wait()
	for range len(d.seen) {
		d.pending = append(d.pending, <-d.seen)
	}
}

// Compare says how event differs from recorded, the event a line recorded, field for field, but for the fields
// lineFields leaves out, or nil when it does not.
func Compare(event, recorded any) error {
	if message, ok := event.(*events.Message); ok {
		line := recorded.(*events.Message)
		if !proto.Equal(line.Message, message.Message) || !proto.Equal(line.RawMessage, message.RawMessage) ||
			!proto.Equal(line.SourceWebMsg, message.SourceWebMsg) {
			return fmt.Errorf("dispatched protobufs differ\n got %v\nwant %v", message.RawMessage, line.RawMessage)
		}
	}
	// The seed recordings predate whatsmeow's StanzaTag; the fake serves their lines as ordinary message stanzas.
	if got, want := lineFields(event, ""), lineFields(recorded, "message"); !reflect.DeepEqual(got, want) {
		return fmt.Errorf("dispatched %+v, want %+v", got, want)
	}
	return nil
}

// lineFields is a copy of event with the fields its comparison leaves out zeroed, and its times in UTC: the same
// instant, which a line decodes in UTC and a stanza's Unix time in the local zone. Left out:
//   - a Message's protobufs, which Compare compares as protobufs;
//   - a KeepAliveTimeout's LastSuccess, when the client last heard a keepalive's answer by its own clock, which runs
//     on the bubble's fake time from 2000, not the recording's.
func lineFields(event any, fallbackStanzaTag string) any {
	switch event := event.(type) {
	case *events.Message:
		copied := *event
		copied.Message, copied.RawMessage, copied.SourceWebMsg = nil, nil, nil
		copied.Info.Timestamp = copied.Info.Timestamp.UTC()
		copied.Info.StanzaTag = cmp.Or(copied.Info.StanzaTag, fallbackStanzaTag)
		return copied
	case *events.Receipt:
		copied := *event
		copied.Timestamp = copied.Timestamp.UTC()
		return copied
	case *events.PushName:
		copied, info := *event, *event.Message
		info.Timestamp = info.Timestamp.UTC()
		info.StanzaTag = cmp.Or(info.StanzaTag, fallbackStanzaTag)
		copied.Message = &info
		return copied
	case *events.KeepAliveTimeout:
		return events.KeepAliveTimeout{ErrorCount: event.ErrorCount}
	}
	return event
}
