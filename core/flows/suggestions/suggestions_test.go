package suggestions_test

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/harness/disk"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/chime"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
)

// space is the Space the user's one chat is assigned to, as its creator named it.
const space = "6f1c2d4e-8a9b-4c3d-9e2f-1a2b3c4d5e6f"

// message is the contact's message, the one the chat's window asks about.
const message = "m1"

// chat is the key of the user's chat with the contact, on the test network's account.
var chat = canon.FormatChatKey("testnet", "account", "contact")

// phone is a core signed in to our server's stand-in, with one account on a test network and its chat with a contact.
type phone struct {
	core    *core.Core
	dir     string
	account *bridgev2.UserLogin
	server  *stub.Restartable
	// messageRow is the timeline key of the contact's message, as the open chat's screen last drew it.
	messageRow atomic.Pointer[string]
	// drawn holds the rows the open chat's screen last drew, by key.
	drawn sync.Map
}

// startPhone starts a core signed in to the server, with no core.sqlite before it, so it signs the keychain's token
// out once as an earlier install's (launch.StartSignedInCore says why), then links the account. The server answers
// through the stub of its last Restart. Closing the core is the test's cleanup, once the bubble is idle.
func startPhone(t *testing.T) *phone {
	server := &stub.Restartable{}
	testnet := &network.Connector{ID: "testnet",
		Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &network.Taker{} }}
	p := &phone{dir: t.TempDir(), server: server}
	p.core = core.New(app.Host{Token: "t"}.Serve(), server, &bridge.Network{Connector: testnet,
		Config: config.BuildBridge()})
	if _, err := p.core.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: p.dir,
		ServerUrl: backend.Server}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		synctest.Wait()
		if err := p.core.Close(); err != nil {
			t.Error(err)
		}
	})
	user, err := testnet.FindBridge().GetUserByMXID(t.Context(), bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	if p.account, err = user.NewLogin(t.Context(), &database.UserLogin{ID: "account"}, nil); err != nil {
		t.Fatal(err)
	}
	return p
}

// queue hands the core an event of the contact's in their chat, as the network sends it, and waits for its write.
func (p *phone) queue(t *testing.T, kind bridgev2.RemoteEventType,
	evt func(simplevent.EventMeta) bridgev2.RemoteEvent,
) {
	meta := simplevent.EventMeta{Type: kind, PortalKey: networkid.PortalKey{ID: "contact", Receiver: p.account.ID},
		Sender: bridgev2.EventSender{Sender: "contact"}, Timestamp: time.Now(), CreatePortal: true}
	if res := p.account.QueueRemoteEvent(evt(meta)); !res.Success {
		t.Fatalf("the network's %s was not handled: %v", kind, res.Error)
	}
	synctest.Wait()
}

// receive is the contact sending the message. Its text is not the sentinel, so the sentinel on disk is an option's.
func (p *phone) receive(t *testing.T) {
	p.receiveMessage(t, message, "Lunch?")
}

// receiveMessage is the contact sending the message of network id id, whose text is text.
func (p *phone) receiveMessage(t *testing.T, id networkid.MessageID, text string) {
	p.queue(t, bridgev2.RemoteEventMessage, func(meta simplevent.EventMeta) bridgev2.RemoteEvent {
		return &simplevent.PreConvertedMessage{EventMeta: meta, ID: id, Data: &bridgev2.ConvertedMessage{
			Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
				Content: &event.MessageEventContent{MsgType: event.MsgText, Body: text}}}}}
	})
}

// replyElsewhere is the user replying to the contact's message from another of their devices, which the network
// hands the core as the user's own message.
func (p *phone) replyElsewhere(t *testing.T) {
	p.queue(t, bridgev2.RemoteEventMessage, func(meta simplevent.EventMeta) bridgev2.RemoteEvent {
		meta.Sender = bridgev2.EventSender{IsFromMe: true, Sender: networkid.UserID(p.account.ID)}
		return &simplevent.PreConvertedMessage{EventMeta: meta, ID: "r1", Data: &bridgev2.ConvertedMessage{
			ReplyTo: &networkid.MessageOptionalPartID{MessageID: message},
			Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
				Content: &event.MessageEventContent{MsgType: event.MsgText, Body: "See you then"}}}}}
	})
}

// edit is the contact editing the message.
func (p *phone) edit(t *testing.T) {
	p.queue(t, bridgev2.RemoteEventEdit, func(meta simplevent.EventMeta) bridgev2.RemoteEvent {
		return &simplevent.Message[string]{EventMeta: meta, Data: "edited", TargetMessage: message,
			ConvertEditFunc: func(_ context.Context, _ *bridgev2.Portal, _ bridgev2.MatrixAPI,
				existing []*database.Message, body string,
			) (*bridgev2.ConvertedEdit, error) {
				return &bridgev2.ConvertedEdit{ModifiedParts: []*bridgev2.ConvertedEditPart{{Part: existing[0],
					Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText, Body: body}}}}, nil
			}}
	})
}

// reply is the user replying to the contact's message from the open chat, as the app sends it, and waits for its write.
func (p *phone) reply(t *testing.T) {
	key := p.messageRow.Load()
	if key == nil {
		t.Fatal("the open chat drew no row of the contact's message to reply to")
	}
	if sent, err := p.core.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: chat, ReplyToKey: *key,
		Text: "See you then"}); err != nil || sent.GetQueued() == nil {
		t.Fatalf("Send = %v, %v; want it queued", sent, err)
	}
	synctest.Wait()
}

// enterForeground brings the app to the foreground, and waits for what it starts.
func (p *phone) enterForeground(t *testing.T) {
	if _, err := p.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
}

// open opens the chat from All as its screen does (openIn).
func (p *phone) open(t *testing.T) (closeChat func()) {
	return p.openIn(t, "")
}

// openIn opens the chat as its screen does from the Space keyed spaceKey, "" for All, observing its newest rows until
// the test ends or it calls the close it returns, and waits for what the open starts.
func (p *phone) openIn(t *testing.T, spaceKey string) (closeChat func()) {
	ctx, cancel := context.WithCancel(context.WithoutCancel(t.Context()))
	done := make(chan error, 1)
	go func() {
		done <- p.core.Services.Chat.ObserveTimeline(ctx, &corev1.ObserveTimelineRequest{ChatKey: chat,
			Limit: app.TimelineWindow, SpaceKey: spaceKey}, func(update *corev1.ObserveTimelineResponse) error {
			if update.GetSnapshot() {
				p.drawn.Clear()
			}
			for _, row := range update.GetRows() {
				p.drawn.Store(row.GetKey(), row)
				if !row.GetFromMe() {
					key := row.GetKey()
					p.messageRow.Store(&key)
				}
			}
			return nil
		})
	}()
	closeChat = sync.OnceFunc(func() {
		cancel()
		if err := <-done; err != nil && !errors.Is(err, context.Canceled) {
			t.Error(err)
		}
		synctest.Wait()
	})
	t.Cleanup(closeChat)
	synctest.Wait()
	return closeChat
}

// ring is our server's doorbell for a change of its own, which names no account, as the app hands it to Wake; it waits
// for what the doorbell starts.
func (p *phone) ring(t *testing.T) {
	encoded, err := chime.Encode(&apiv1.Doorbell{})
	if err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(map[string]string{chime.Key: encoded})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.core.Services.Lifecycle.Wake(t.Context(), &corev1.WakeRequest{Doorbell: string(payload),
		Deadline: timestamppb.New(time.Now().Add(time.Minute))}); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
}

// readDrawnOptions reads the options the open chat's screen last drew under the contact's message: each option's words
// and the name of its Space, "arriving" while they arrive, and none for a plain message.
func (p *phone) readDrawnOptions(t *testing.T) []string {
	synctest.Wait()
	key := p.messageRow.Load()
	if key == nil {
		t.Fatal("the open chat drew no row of the contact's message")
	}
	row, ok := p.drawn.Load(*key)
	if !ok {
		t.Fatal("the open chat's screen holds no row of the contact's message")
	}
	switch suggestions := row.(*corev1.TimelineRow).GetSuggestions().GetState().(type) {
	case *corev1.TimelineRow_Suggestions_Arriving_:
		return []string{"arriving"}
	case *corev1.TimelineRow_Suggestions_Ready_:
		var drawn []string
		for _, option := range suggestions.Ready.GetOptions() {
			drawn = append(drawn, option.GetText()+" · "+option.GetSpaceName())
		}
		return drawn
	}
	return nil
}

// readReplies reads what the core holds of the chat's flags and options.
func (p *phone) readReplies(t *testing.T) ([]string, []disk.HeldOptions) {
	synctest.Wait()
	return disk.ReadReplies(t, p.dir)
}

// holdsOptionWords reports whether core.sqlite or its WAL still holds an option's words: a drop that leaves them in a
// WAL frame keeps them on disk past the unassign or invalidation that dropped them (C12).
func (p *phone) holdsOptionWords(t *testing.T) bool {
	synctest.Wait()
	held, err := sink.FindSentinelInDatabase(filepath.Join(p.dir, "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	return held
}

// makeState is the user's state at version, holding spaces; it funds the chats of every paid one.
func makeState(version uint64, spaces ...*apiv1.Space) *apiv1.GetStateResponse {
	funded := &apiv1.FundedChats{}
	for _, s := range spaces {
		if s.GetEntitlement() != nil {
			funded.Keys = append(funded.Keys, s.GetChats()...)
		}
	}
	slices.Sort(funded.Keys)
	return &apiv1.GetStateResponse{StateVersion: version, UserId: backend.User, Spaces: spaces,
		Funded: &apiv1.FundedChats{Keys: slices.Compact(funded.Keys)}}
}

// makePaidSpace makes the Space, paid for with no end, holding the chat.
func makePaidSpace() *apiv1.Space {
	return &apiv1.Space{Id: space, Name: "Work", Entitlement: &apiv1.Entitlement{}, Chats: []string{chat}}
}

// answerState returns the server answering a read of its state naming etag with state, or Not Modified for nil.
func answerState(t *testing.T, etag string, state *apiv1.GetStateResponse) stub.Exchange {
	e, err := backend.AnswerState(etag, state, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// deriveETag derives the ETag the server answers state under.
func deriveETag(t *testing.T, state *apiv1.GetStateResponse) string {
	tag, err := backend.DeriveETag(state)
	if err != nil {
		t.Fatal(err)
	}
	return tag
}

// answerUpload returns the server taking the chat's window, answered with a receipt whose summary flags replyable.
func answerUpload(t *testing.T, replyable ...string) stub.Exchange {
	e, err := backend.ExpectUpload(chat, &apiv1.UploadWindowResponse{
		Outcome: backend.Receipt.Outcome, Summary: &apiv1.WindowSummary{Replyable: replyable}})
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// answerSignOut returns the server signing the session's device out.
func answerSignOut(t *testing.T) stub.Exchange {
	e, err := backend.AnswerSignOut()
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// expectGet returns the server taking a Get about the message alone in the Space, answered with res, or refused with
// code when res is nil.
func expectGet(t *testing.T, res *apiv1.SuggestionServiceGetResponse, code connect.Code) stub.Exchange {
	return expectGetAbout(t, []string{message}, res, code)
}

// expectGetAbout returns the server taking a Get about the messages ids, oldest first, in the Space, answered with res,
// or refused with code when res is nil.
func expectGetAbout(t *testing.T, ids []string, res *apiv1.SuggestionServiceGetResponse,
	code connect.Code,
) stub.Exchange {
	return expectGetIn(t, space, ids, res, code)
}

// expectGetIn returns the server taking a Get about the messages ids, oldest first, in the Space keyed spaceKey,
// answered with res, or refused with code when res is nil.
func expectGetIn(t *testing.T, spaceKey string, ids []string, res *apiv1.SuggestionServiceGetResponse,
	code connect.Code,
) stub.Exchange {
	answer, err := backend.RefuseSuggestions(code)
	if res != nil {
		answer, err = backend.AnswerSuggestions(res)
	}
	if err != nil {
		t.Fatal(err)
	}
	return backend.ExpectSuggestions(func(req *apiv1.SuggestionServiceGetRequest) error {
		if req.GetSpaceId() != spaceKey || req.GetChatKey() != chat || !slices.Equal(req.GetMessageIds(), ids) {
			return errors.New("not a Get about the contact's messages in the chat's Space")
		}
		return nil
	}, answer)
}

// expectGenerate returns the server taking a Generate for the contact's message of network id id, with its words, in
// the Space, answered with one option of text, none for "", or refused with code when code is not 0.
func expectGenerate(t *testing.T, id, text string, code connect.Code) stub.Exchange {
	return expectGenerateIn(t, space, id, text, code)
}

// expectGenerateIn is expectGenerate in the Space keyed spaceKey.
func expectGenerateIn(t *testing.T, spaceKey, id, text string, code connect.Code) stub.Exchange {
	answer, err := backend.RefuseSuggestions(code)
	if code == 0 {
		res := &apiv1.GenerateResponse{}
		if text != "" {
			res.Options = []*apiv1.SuggestionOption{{Text: text}}
		}
		answer, err = backend.AnswerGenerate(res)
	}
	if err != nil {
		t.Fatal(err)
	}
	return backend.ExpectGenerate(func(req *apiv1.GenerateRequest) error {
		target := req.GetTarget()
		if req.GetSpaceId() != spaceKey || req.GetChatKey() != chat || target.GetId() != id ||
			len(target.GetParts()) != 1 || target.GetParts()[0].GetText() == "" || target.GetSender() != "contact" {
			return errors.New("not a Generate for the contact's message, with its words, in the chat's Space")
		}
		return nil
	}, answer)
}

// answerFlags is Get's answer flagging each of ids, with no options.
func answerFlags(ids ...string) *apiv1.SuggestionServiceGetResponse {
	res := &apiv1.SuggestionServiceGetResponse{}
	for _, id := range ids {
		res.Messages = append(res.Messages, &apiv1.FlaggedMessage{Id: id})
	}
	return res
}

// readNone reads the none marks the core holds.
func (p *phone) readNone(t *testing.T) []disk.HeldNone {
	synctest.Wait()
	return disk.ReadReplyNone(t, p.dir)
}

// reportTaken reports whether taken, an exchange's NotifyTaken channel, is closed: whether the server was sent it.
func reportTaken(taken <-chan struct{}) bool {
	select {
	case <-taken:
		return true
	default:
		return false
	}
}

// answerOptions is Get's answer flagging the message, with one option of text, or none for "".
func answerOptions(text string) *apiv1.SuggestionServiceGetResponse {
	flagged := &apiv1.FlaggedMessage{Id: message}
	if text != "" {
		flagged.Options = []*apiv1.SuggestionOption{{Text: text}}
	}
	return &apiv1.SuggestionServiceGetResponse{Messages: []*apiv1.FlaggedMessage{flagged}}
}

// option is the option the server makes for the message: its text is the sentinel, since it may echo a memory.
const option = "Sure, " + sink.Sentinel

// held is what the core holds once the Space's option for the message has arrived.
var held = []disk.HeldOptions{{Message: message, Space: space, Texts: []string{option}}}

// holdOption brings the phone to where a screen observes the chat and the core holds the Space's option for the
// message, which arrived by Get as the chat opened. It returns the state the core holds, under its ETag.
func holdOption(t *testing.T) (*phone, string) {
	p := startPhone(t)
	state := makeState(1, makePaidSpace())
	p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", state), answerUpload(t)))
	p.receive(t)
	p.enterForeground(t)
	p.server.Restart(stub.New(t, expectGet(t, answerOptions(option), 0)))
	p.open(t)
	if flags, options := p.readReplies(t); !slices.Equal(flags, []string{message}) || !matchHeld(options, held) {
		t.Fatalf("as the chat opens the core holds the flags %v and options %v; want the message's flag and option",
			flags, options)
	}
	return p, deriveETag(t, state)
}

// matchHeld reports whether a and b are the same options of the same messages and Spaces, in the same order.
func matchHeld(a, b []disk.HeldOptions) bool {
	return slices.EqualFunc(a, b, func(x, y disk.HeldOptions) bool {
		return x.Message == y.Message && x.Space == y.Space && slices.Equal(x.Texts, y.Texts)
	})
}

// A window's upload answered with a summary flags its messages that need a reply: the core keeps the flag, with no
// options, and asks the server nothing more, since no screen observes the chat.
func TestAnUploadsAnswerFlagsTheMessagesThatNeedAReply(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", makeState(1, makePaidSpace())),
			answerUpload(t, message)))
		p.receive(t)
		p.enterForeground(t)
		if flags, options := p.readReplies(t); !slices.Equal(flags, []string{message}) || len(options) != 0 {
			t.Errorf("the core holds the flags %v and %d options; want the uploaded message's flag alone", flags,
				len(options))
		}
	})
}

// Another member's window flagged the message, so the upload's own answer flags nothing; Get, which the core asks as
// the chat opens about the window's incoming messages in the chat's paid Space, answers the flag with the Space's
// option, and the core keeps both.
func TestAnotherMembersFlagArrivesByGetAsTheChatOpens(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		holdOption(t)
	})
}

// Each change keeps or drops the option the core holds, while a screen observes the chat. The server's own changes
// reach the core by its doorbell, which reads the state again and asks Get again: an answer of no options drops the
// held one; a state that unassigns the chat, or no longer lists the Space, drops it with no Get; a Get refused while
// the state still lists the chat drops nothing; and a lapsed Space keeps its options and flags, and the core asks Get
// nothing about it (the strict stub fails any call it does not expect). The contact's edit drops it with no call, and
// a foreground asks Get again. A drop leaves no word of the option in core.sqlite or its WAL, whichever write makes it.
func TestEachChangeKeepsOrDropsTheHeldOption(t *testing.T) {
	t.Parallel()
	unassigned := &apiv1.Space{Id: space, Name: "Work", Entitlement: &apiv1.Entitlement{}}
	lapsed := &apiv1.Space{Id: space, Name: "Work", Chats: []string{chat}}
	for name, tc := range map[string]struct {
		exchanges func(t *testing.T, etag string) []stub.Exchange
		change    func(*phone, *testing.T)
		want      []disk.HeldOptions
	}{
		"a doorbell whose Get answers none drops it": {
			exchanges: func(t *testing.T, etag string) []stub.Exchange {
				// The message, flagged with none, is a miss, whose generation answers none too.
				return []stub.Exchange{answerState(t, etag, nil), expectGet(t, answerOptions(""), 0),
					expectGenerate(t, message, "", 0)}
			},
			change: (*phone).ring,
		},
		"a doorbell whose state unassigns the chat drops it": {
			exchanges: func(t *testing.T, etag string) []stub.Exchange {
				return []stub.Exchange{answerState(t, etag, makeState(2, unassigned))}
			},
			change: (*phone).ring,
		},
		"a doorbell whose state no longer lists the Space drops it": {
			exchanges: func(t *testing.T, etag string) []stub.Exchange {
				return []stub.Exchange{answerState(t, etag, makeState(2))}
			},
			change: (*phone).ring,
		},
		"a refused Get while the state still lists the chat keeps it": {
			exchanges: func(t *testing.T, etag string) []stub.Exchange {
				return []stub.Exchange{answerState(t, etag, nil), expectGet(t, nil, connect.CodePermissionDenied),
					answerState(t, etag, nil)}
			},
			change: (*phone).ring,
			want:   held,
		},
		"a lapsed Space keeps it, and is asked nothing": {
			exchanges: func(t *testing.T, etag string) []stub.Exchange {
				return []stub.Exchange{answerState(t, etag, makeState(2, lapsed))}
			},
			change: func(p *phone, t *testing.T) {
				p.ring(t)
				p.enterForeground(t)
			},
			want: held,
		},
		"the contact's edit drops it": {
			exchanges: func(*testing.T, string) []stub.Exchange { return nil },
			change:    (*phone).edit,
		},
		"a foreground asks again, and keeps the new option": {
			exchanges: func(t *testing.T, _ string) []stub.Exchange {
				return []stub.Exchange{expectGet(t, answerOptions("Later, "+sink.Sentinel), 0)}
			},
			change: (*phone).enterForeground,
			want:   []disk.HeldOptions{{Message: message, Space: space, Texts: []string{"Later, " + sink.Sentinel}}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				p, etag := holdOption(t)
				p.server.Restart(stub.New(t, tc.exchanges(t, etag)...))
				tc.change(p, t)
				flags, options := p.readReplies(t)
				if !matchHeld(options, tc.want) {
					t.Errorf("the core holds the options %v; want %v", options, tc.want)
				}
				if !slices.Equal(flags, []string{message}) {
					t.Errorf("the core holds the flags %v; want the message's, kept", flags)
				}
				if len(tc.want) == 0 && p.holdsOptionWords(t) {
					t.Error("core.sqlite or its WAL still holds the dropped option's words")
				}
			})
		})
	}
}

// A Get answered after a doorbell's state unassigned the chat keeps nothing of its answer: the state read dropped the
// Space's options of the chat while the Get was in flight, and the answer, from before the unassign, does not bring
// them back.
func TestAGetAnsweredAfterAnUnassignKeepsNothing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		state := makeState(1, makePaidSpace())
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", state), answerUpload(t)))
		p.receive(t)
		p.enterForeground(t)
		release, taken := make(chan struct{}), make(chan struct{})
		unassigned := makeState(2, &apiv1.Space{Id: space, Name: "Work", Entitlement: &apiv1.Entitlement{}})
		p.server.Restart(stub.New(t, stub.NotifyTaken(stub.HoldUntil(expectGet(t, answerOptions(option), 0), release),
			taken), answerState(t, deriveETag(t, state), unassigned)))
		p.open(t)
		<-taken
		p.ring(t)
		close(release)
		if flags, options := p.readReplies(t); len(options) != 0 {
			t.Errorf("the core holds the options %v and flags %v after the unassign; want no options", options, flags)
		}
	})
}

// A Get answered while a doorbell's state read is in flight, a state that unassigns the chat, is kept, since the held
// state still lists the chat; the state's write then drops it, and leaves no word of it on disk. The case guards that
// outcome; it cannot place the Get's commit between the state's fetch and its write.
func TestAGetAnsweredDuringAnUnassignsReadLeavesNoWordOfIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		state := makeState(1, makePaidSpace())
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", state), answerUpload(t)))
		p.receive(t)
		p.enterForeground(t)
		releaseGet, takenGet := make(chan struct{}), make(chan struct{})
		releaseState, takenState := make(chan struct{}), make(chan struct{})
		unassigned := makeState(2, &apiv1.Space{Id: space, Name: "Work", Entitlement: &apiv1.Entitlement{}})
		p.server.Restart(stub.New(t,
			stub.NotifyTaken(stub.HoldUntil(expectGet(t, answerOptions(option), 0), releaseGet), takenGet),
			stub.NotifyTaken(stub.HoldUntil(answerState(t, deriveETag(t, state), unassigned), releaseState), takenState)))
		p.open(t)
		<-takenGet
		p.ring(t)
		<-takenState
		close(releaseGet)
		if _, options := p.readReplies(t); !matchHeld(options, held) {
			t.Fatalf("while the state read is in flight the core holds the options %v; want the answer's", options)
		}
		close(releaseState)
		if flags, options := p.readReplies(t); len(options) != 0 {
			t.Errorf("the core holds the options %v and flags %v after the unassign; want no options", options, flags)
		}
		if p.holdsOptionWords(t) {
			t.Error("core.sqlite or its WAL still holds the option's words after the unassign")
		}
	})
}

// An option the user's reply or the contact's edit dropped leaves no word of it on disk once a doorbell's state
// unassigns the chat: the change that dropped it made the option stale, and the unassign revokes the memories it may
// echo, but the unassign's own write finds nothing left to drop, so the change's write must not have left it in the WAL.
func TestAChangesDroppedOptionLeavesNoWordOfItAfterAnUnassign(t *testing.T) {
	t.Parallel()
	unassigned := &apiv1.Space{Id: space, Name: "Work", Entitlement: &apiv1.Entitlement{}}
	for name, change := range map[string]func(*phone, *testing.T){
		"the user's reply":                     (*phone).reply,
		"the user's reply from another device": (*phone).replyElsewhere,
		"the contact's edit":                   (*phone).edit,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				p, etag := holdOption(t)
				p.server.Restart(stub.New(t))
				change(p, t)
				p.server.Restart(stub.New(t, answerState(t, etag, makeState(2, unassigned))))
				p.ring(t)
				if flags, options := p.readReplies(t); len(options) != 0 {
					t.Errorf("the core holds the options %v and flags %v after the unassign; want none", options, flags)
				}
				if p.holdsOptionWords(t) {
					t.Error("core.sqlite or its WAL still holds the option's words after the unassign")
				}
			})
		})
	}
}

// A sign-out keeps the flags and options, as it keeps the chats they belong to.
func TestASignOutKeepsTheFlagsAndOptions(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p, _ := holdOption(t)
		// Away from the foreground no upload loop reads the state again, which the keychain's token, which the test's
		// host keeps answering, would have the server refuse.
		if _, err := p.core.Services.Lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		p.server.Restart(stub.New(t, answerSignOut(t)))
		if _, err := p.core.Services.Session.SignOut(t.Context(), &corev1.SignOutRequest{}); err != nil {
			t.Fatal(err)
		}
		if flags, options := p.readReplies(t); !slices.Equal(flags, []string{message}) || !matchHeld(options, held) {
			t.Errorf("after the sign-out the core holds the flags %v and options %v; want both kept", flags, options)
		}
	})
}

// openWithMiss brings the phone to where the contact's message is flagged with no options for the chat's paid Space,
// then opens the chat, where Get answers the flag with none and the core asks Generate once for it, answered as
// exchanges say. It returns the close of the chat's screen.
func openWithMiss(t *testing.T, exchanges ...stub.Exchange) (*phone, func()) {
	p := startPhone(t)
	p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", makeState(1, makePaidSpace())),
		answerUpload(t)))
	p.receive(t)
	p.enterForeground(t)
	p.server.Restart(stub.New(t, append([]stub.Exchange{expectGet(t, answerOptions(""), 0)}, exchanges...)...))
	return p, p.open(t)
}

// derivePaidETag derives the ETag of the state the phone holds once openWithMiss has opened the chat.
func derivePaidETag(t *testing.T) string {
	return deriveETag(t, makeState(1, makePaidSpace()))
}

// A flagged message the chat opens on with no options gets them: Get answers the flag with none, the core sends
// Generate the message with its words once, and keeps the options it answers. A foreground then asks Get again, which
// answers them, and sends no Generate (the strict stub fails any call it does not expect).
func TestAMissIsGeneratedOnceAsTheChatOpens(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p, _ := openWithMiss(t, expectGenerate(t, message, option, 0))
		if _, options := p.readReplies(t); !matchHeld(options, held) {
			t.Fatalf("after the open the core holds the options %v; want the generated one", options)
		}
		p.server.Restart(stub.New(t, expectGet(t, answerOptions(option), 0)))
		p.enterForeground(t)
		if _, options := p.readReplies(t); !matchHeld(options, held) || len(p.readNone(t)) != 0 {
			t.Errorf("after a foreground the core holds the options %v and none marks %v; want the option alone",
				options, p.readNone(t))
		}
	})
}

// A flagged message that holds its options is never generated: neither the open that brought them by Get, nor a
// foreground, nor a doorbell sends a Generate.
func TestAHeldOptionIsNeverGenerated(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p, etag := holdOption(t)
		p.server.Restart(stub.New(t, expectGet(t, answerOptions(option), 0), answerState(t, etag, nil),
			expectGet(t, answerOptions(option), 0)))
		p.enterForeground(t)
		p.ring(t)
		if _, options := p.readReplies(t); !matchHeld(options, held) {
			t.Errorf("the core holds the options %v; want the one Get answered", options)
		}
	})
}

// A chat opened on three flagged messages with no options asks Generate for the newest two at once, and for the third
// only once one of them has answered: at most two generations are in flight for a chat.
func TestAChatHasAtMostTwoGenerationsInFlight(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", makeState(1, makePaidSpace())),
			answerUpload(t)))
		ids := []string{"m1", "m2", "m3"}
		for _, id := range ids {
			p.receiveMessage(t, networkid.MessageID(id), "Lunch "+id+"?")
		}
		p.enterForeground(t)
		release, taken := map[string]chan struct{}{}, map[string]chan struct{}{}
		exchanges := []stub.Exchange{expectGetAbout(t, ids, answerFlags(ids...), 0)}
		for _, id := range ids {
			release[id], taken[id] = make(chan struct{}), make(chan struct{})
			exchanges = append(exchanges, stub.NotifyTaken(stub.HoldUntil(
				expectGenerate(t, id, "Sure, "+id+" "+sink.Sentinel, 0), release[id]), taken[id]))
		}
		p.server.Restart(stub.New(t, exchanges...))
		p.open(t)
		synctest.Wait()
		if sent := []bool{reportTaken(taken["m1"]), reportTaken(taken["m2"]), reportTaken(taken["m3"])}; !slices.Equal(
			sent, []bool{false, true, true}) {
			t.Fatalf("as the chat opens Generate was sent for m1, m2, m3: %v; want the newest two alone", sent)
		}
		close(release["m3"])
		synctest.Wait()
		if !reportTaken(taken["m1"]) {
			t.Fatal("once m3's generation answered, m1's was not sent")
		}
		close(release["m2"])
		close(release["m1"])
		if _, options := p.readReplies(t); len(options) != len(ids) {
			t.Errorf("the core holds the options %v; want each message's", options)
		}
	})
}

// A message flagged by a live window's upload, in a chat a screen observes in the foreground, gets its options without
// a reopen: the upload's answer flags it, and the core sends Generate for it.
func TestANewFlagOnAnOpenChatIsGenerated(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", makeState(1, makePaidSpace()))))
		p.enterForeground(t)
		p.server.Restart(stub.New(t, answerUpload(t, message), expectGenerate(t, message, option, 0)))
		p.open(t)
		p.receive(t)
		// A commit starts the next pass no sooner than its pacing gap after the last began.
		time.Sleep(time.Minute)
		if flags, options := p.readReplies(t); !slices.Equal(flags, []string{message}) || !matchHeld(options, held) {
			t.Errorf("after the upload's answer the core holds the flags %v and options %v; want the flag and the "+
				"generated option", flags, options)
		}
	})
}

// A generation that is refused, fails or answers none marks the message as having none, so the screen draws a plain
// message, never options still arriving: the core keeps no options, and neither a foreground's Get nor a second
// screen on the open chat sends a Generate after it. A refusal of the chat reads the state again, as Get's does. Only
// the chat's next open, once its screens have closed, asks for it again.
func TestARefusedGenerationLeavesTheMessageWithNoneUntilTheNextOpen(t *testing.T) {
	t.Parallel()
	for name, exchanges := range map[string]func(t *testing.T) []stub.Exchange{
		"the month spent": func(t *testing.T) []stub.Exchange {
			return []stub.Exchange{expectGenerate(t, message, "", connect.CodeResourceExhausted)}
		},
		"the server down": func(t *testing.T) []stub.Exchange {
			return []stub.Exchange{expectGenerate(t, message, "", connect.CodeUnavailable)}
		},
		"an answer of none": func(t *testing.T) []stub.Exchange {
			return []stub.Exchange{expectGenerate(t, message, "", 0)}
		},
		"the chat not shared": func(t *testing.T) []stub.Exchange {
			return []stub.Exchange{expectGenerate(t, message, "", connect.CodePermissionDenied),
				answerState(t, derivePaidETag(t), nil)}
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				p, closeChat := openWithMiss(t, exchanges(t)...)
				none := []disk.HeldNone{{Message: message, Space: space}}
				if _, options := p.readReplies(t); len(options) != 0 || !slices.Equal(p.readNone(t), none) {
					t.Fatalf("after the generation the core holds the options %v and none marks %v; want the "+
						"message marked none", options, p.readNone(t))
				}
				p.server.Restart(stub.New(t, expectGet(t, answerOptions(""), 0), expectGet(t, answerOptions(""), 0)))
				p.enterForeground(t)
				closeSecond := p.open(t)
				if !slices.Equal(p.readNone(t), none) {
					t.Fatalf("after a foreground and a second screen the core holds the none marks %v; want the "+
						"message's kept", p.readNone(t))
				}
				closeSecond()
				closeChat()
				p.server.Restart(stub.New(t, expectGet(t, answerOptions(""), 0),
					expectGenerate(t, message, option, 0)))
				p.open(t)
				if _, options := p.readReplies(t); !matchHeld(options, held) || len(p.readNone(t)) != 0 {
					t.Errorf("after the next open the core holds the options %v and none marks %v; want the "+
						"generated option alone", options, p.readNone(t))
				}
			})
		})
	}
}

// A generation refused for a reason not its target's own, a month spent or the server down, stops the chat's others:
// the misses waiting behind it are marked none and sent nowhere, while one already in flight still keeps its answer.
func TestARefusedGenerationSendsNoMoreOfTheChat(t *testing.T) {
	t.Parallel()
	for name, code := range map[string]connect.Code{
		"the month spent": connect.CodeResourceExhausted,
		"the server down": connect.CodeUnavailable,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				p := startPhone(t)
				p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", makeState(1, makePaidSpace())),
					answerUpload(t)))
				ids := []string{"m1", "m2", "m3"}
				for _, id := range ids {
					p.receiveMessage(t, networkid.MessageID(id), "Lunch "+id+"?")
				}
				p.enterForeground(t)
				release, taken := make(chan struct{}), make(chan struct{})
				p.server.Restart(stub.New(t, expectGetAbout(t, ids, answerFlags(ids...), 0),
					expectGenerate(t, "m3", "", code),
					stub.NotifyTaken(stub.HoldUntil(expectGenerate(t, "m2", option, 0), release), taken)))
				p.open(t)
				if !reportTaken(taken) {
					t.Fatal("as the chat opens the core sent no Generate for m2")
				}
				close(release)
				_, options := p.readReplies(t)
				if want := []disk.HeldOptions{{Message: "m2", Space: space, Texts: []string{option}}}; !matchHeld(
					options, want) {
					t.Errorf("the core holds the options %v; want m2's alone", options)
				}
				if want := []disk.HeldNone{{Message: "m1", Space: space}, {Message: "m3", Space: space}}; !slices.Equal(
					p.readNone(t), want) {
					t.Errorf("the core holds the none marks %v; want m1's and m3's", p.readNone(t))
				}
			})
		})
	}
}

// A Get that fails as the chat opens still has the flagged messages the phone holds generated: the upload's answer
// flagged the message with no screen on the chat, and the open's Get finds the server down, yet the core asks Generate
// for it.
func TestAFailedGetStillGeneratesTheHeldFlags(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", makeState(1, makePaidSpace())),
			answerUpload(t, message)))
		p.receive(t)
		p.enterForeground(t)
		p.server.Restart(stub.New(t, expectGet(t, nil, connect.CodeUnavailable), expectGenerate(t, message, option, 0)))
		p.open(t)
		if _, options := p.readReplies(t); !matchHeld(options, held) {
			t.Errorf("after the open the core holds the options %v; want the generated one", options)
		}
	})
}

// A flagged message with no options in a Space the held state shows lapsed is sent to no server: the chat opens, and
// the core asks neither Get nor Generate about it (C153).
func TestALapsedSpaceGeneratesNothing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		state := makeState(1, makePaidSpace())
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", state), answerUpload(t, message)))
		p.receive(t)
		p.enterForeground(t)
		lapsed := makeState(2, &apiv1.Space{Id: space, Name: "Work", Chats: []string{chat}})
		p.server.Restart(stub.New(t, answerState(t, deriveETag(t, state), lapsed)))
		p.ring(t)
		p.open(t)
		p.enterForeground(t)
		if flags, options := p.readReplies(t); !slices.Equal(flags, []string{message}) || len(options) != 0 {
			t.Errorf("the core holds the flags %v and options %v; want the flag alone", flags, options)
		}
	})
}

// A Generate answered after a doorbell's state unassigned the chat keeps nothing of its answer: the unassign took the
// Space's options of the chat while the generation was in flight, and the answer, from before it, does not bring them
// back.
func TestAGenerationAnsweredAfterAnUnassignKeepsNothing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		release, taken := make(chan struct{}), make(chan struct{})
		p, _ := openWithMiss(t, stub.NotifyTaken(stub.HoldUntil(expectGenerate(t, message, option, 0), release),
			taken))
		if !reportTaken(taken) {
			t.Fatal("as the chat opens the core sent no Generate for the message")
		}
		unassigned := makeState(2, &apiv1.Space{Id: space, Name: "Work", Entitlement: &apiv1.Entitlement{}})
		p.server.Restart(stub.New(t, answerState(t, derivePaidETag(t), unassigned)))
		p.ring(t)
		close(release)
		if _, options := p.readReplies(t); len(options) != 0 {
			t.Errorf("the core holds the options %v after the unassign; want none", options)
		}
		if p.holdsOptionWords(t) {
			t.Error("core.sqlite or its WAL holds the generated option's words after the unassign")
		}
	})
}

// family is a second paid Space the chat is assigned to, after the first.
const family = "0b7e5a1c-3d2f-4e6a-8b9c-7d6e5f4a3b2c"

// A chat in two paid Spaces shows, opened from All, the options of the first and, opened from the second, the second's
// (SU-6): its Get and its Generate name the Space the chat is viewed in, and its row carries that Space's options,
// with the Space's name, from the first frame the core has them.
func TestAChatOpenedFromASecondSpaceShowsThatSpacesOptions(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		state := makeState(1, makePaidSpace(), &apiv1.Space{Id: family, Name: "Family",
			Entitlement: &apiv1.Entitlement{}, Chats: []string{chat}})
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", state), answerUpload(t, message)))
		p.receive(t)
		p.enterForeground(t)
		p.server.Restart(stub.New(t, expectGet(t, answerOptions("At noon"), 0)))
		closeAll := p.open(t)
		if drawn := p.readDrawnOptions(t); !slices.Equal(drawn, []string{"At noon · Work"}) {
			t.Fatalf("opened from All the message draws %v; want the first Space's option", drawn)
		}
		closeAll()
		p.server.Restart(stub.New(t, expectGetIn(t, family, []string{message}, answerFlags(message), 0),
			expectGenerateIn(t, family, message, "Bring the cake", 0)))
		p.openIn(t, family)
		if drawn := p.readDrawnOptions(t); !slices.Equal(drawn, []string{"Bring the cake · Family"}) {
			t.Errorf("opened from the second Space the message draws %v; want that Space's option", drawn)
		}
	})
}

// Each Space's generations of a chat are its own: a chat open from All and from a second Space at once, the first
// Space's Generate in flight, sends the second's for the same message too, rather than taking it for the first's.
func TestEachSpaceGeneratesAChatsMessageWhileAnotherSpacesGenerationIsInFlight(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		state := makeState(1, makePaidSpace(), &apiv1.Space{Id: family, Name: "Family",
			Entitlement: &apiv1.Entitlement{}, Chats: []string{chat}})
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", state), answerUpload(t, message)))
		p.receive(t)
		p.enterForeground(t)
		release, taken := make(chan struct{}), make(chan struct{})
		defer close(release)
		p.server.Restart(stub.New(t, expectGet(t, answerFlags(message), 0),
			stub.HoldUntil(expectGenerate(t, message, "At noon", 0), release),
			expectGetIn(t, family, []string{message}, answerFlags(message), 0),
			stub.NotifyTaken(expectGenerateIn(t, family, message, "Bring the cake", 0), taken)))
		p.open(t)
		p.openIn(t, family)
		if !reportTaken(taken) {
			t.Error("the second Space's Generate waits on the first's")
		}
	})
}
