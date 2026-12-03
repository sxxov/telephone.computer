package phone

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

// WatchDispatched watches what client dispatches from now on. A handler added after another sees each event as that one
// left it: mautrix-whatsapp's connector adds its own first, and fills a PN sender's or chat's LID in place.
func WatchDispatched(client *whatsmeow.Client) *Dispatched {
	watch := &Dispatched{seen: make(chan any, unread)}
	client.AddEventHandler(func(event any) { watch.seen <- event })
	return watch
}

// Take waits for the bubble to settle and takes the first dispatched event of recorded's type that equals it (Compare),
// else the first of its type, or fails, naming what did not come. Events whatsmeow dispatches from goroutines of their
// own (a push name, a disconnect, a keepalive timeout) are taken in the recording's order, whichever came first. Only a
// Connected or a KeepAliveTimeout lets fake time run for its event, up to waitFor.
func (d *Dispatched) Take(recorded any) (any, error) {
	d.collectSeen()
	want := reflect.TypeOf(recorded)
	for {
		// Of the events of its type, the one equal to recorded, if one is: once a sync key comes, whatsmeow dispatches
		// each app state collection's full sync completed in the order of appstate.AllPatchNames, which is not the
		// order pairing-history recorded them in.
		taken := -1
		for i, event := range d.pending {
			if reflect.TypeOf(event) != want {
				continue
			}
			if CompareDispatched(event, recorded) == nil {
				taken = i
				break
			}
			if taken < 0 {
				taken = i
			}
		}
		if taken >= 0 {
			event := d.pending[taken]
			d.pending = slices.Delete(d.pending, taken, taken+1)
			return event, nil
		}
		switch recorded.(type) {
		case *events.Connected, *events.KeepAliveTimeout:
		default:
			return nil, fmt.Errorf("the client dispatched no %T, only %s", recorded, d.listKinds())
		}
		select {
		case event := <-d.seen:
			d.pending = append(d.pending, event)
		case <-time.After(waitFor):
			return nil, fmt.Errorf("the client dispatched no %T in %s", recorded, waitFor)
		}
	}
}

// TakeRest is every event dispatched once the bubble settles that no Take has taken.
func (d *Dispatched) TakeRest() []any {
	d.collectSeen()
	return d.pending
}

// listKinds names the type of each event dispatched and not yet taken, never its content.
func (d *Dispatched) listKinds() string {
	kinds := make([]string, len(d.pending))
	for i, event := range d.pending {
		kinds[i] = fmt.Sprintf("%T", event)
	}
	return fmt.Sprint(kinds)
}

func (d *Dispatched) collectSeen() {
	synctest.Wait()
	for range len(d.seen) {
		d.pending = append(d.pending, <-d.seen)
	}
}

// CompareDispatched says how event differs from recorded, the event a line recorded, field for field, but for the
// fields lineFields leaves out, or nil when it does not.
func CompareDispatched(event, recorded any) error {
	if reflect.TypeOf(event) != reflect.TypeOf(recorded) {
		return fmt.Errorf("dispatched %T, want %T", event, recorded)
	}
	// The seed recordings predate whatsmeow's StanzaTag; the fake serves their lines as ordinary message stanzas.
	got, gotProtos := splitLineFields(event, "")
	want, wantProtos := splitLineFields(recorded, "message")
	if !reflect.DeepEqual(got, want) {
		return fmt.Errorf("dispatched %+v, want %+v", got, want)
	}
	if !slices.EqualFunc(gotProtos, wantProtos, proto.Equal) {
		return fmt.Errorf("dispatched %T protobuf fields differ", event)
	}
	return nil
}

// splitLineFields separates the protobuf fields for comparison and puts times in UTC: a line decodes in UTC and a
// stanza's Unix time in the local zone. It omits KeepAliveTimeout.LastSuccess, which follows the bubble's clock.
func splitLineFields(event any, fallbackStanzaTag string) (any, []proto.Message) {
	switch event := event.(type) {
	case *events.Message:
		copied := *event
		copied.Message, copied.RawMessage, copied.SourceWebMsg = nil, nil, nil
		copied.Info.Timestamp = copied.Info.Timestamp.UTC()
		copied.Info.StanzaTag = cmp.Or(copied.Info.StanzaTag, fallbackStanzaTag)
		return copied, []proto.Message{event.Message, event.RawMessage, event.SourceWebMsg}
	case *events.Receipt:
		copied := *event
		copied.Timestamp = copied.Timestamp.UTC()
		return copied, nil
	case *events.PushName:
		copied, info := *event, *event.Message
		info.Timestamp = info.Timestamp.UTC()
		info.StanzaTag = cmp.Or(info.StanzaTag, fallbackStanzaTag)
		copied.Message = &info
		return copied, nil
	case *events.AppState:
		return event.Index, []proto.Message{event.SyncActionValue}
	case *events.Pin:
		copied := *event
		copied.Timestamp, copied.Action = copied.Timestamp.UTC(), nil
		return copied, []proto.Message{event.Action}
	case *events.Archive:
		copied := *event
		copied.Timestamp, copied.Action = copied.Timestamp.UTC(), nil
		return copied, []proto.Message{event.Action}
	case *events.Mute:
		copied := *event
		copied.Timestamp, copied.Action = copied.Timestamp.UTC(), nil
		return copied, []proto.Message{event.Action}
	case *events.MarkChatAsRead:
		copied := *event
		copied.Timestamp, copied.Action = copied.Timestamp.UTC(), nil
		return copied, []proto.Message{event.Action}
	case *events.KeepAliveTimeout:
		return events.KeepAliveTimeout{ErrorCount: event.ErrorCount}, nil
	}
	return event, nil
}
