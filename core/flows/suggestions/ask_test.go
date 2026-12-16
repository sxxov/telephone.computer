package suggestions_test

import (
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/backend"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
)

// words is what the user asks a reply to do, as the sheet's Ask field sends it: content, so the sentinel.
const words = "say yes, but after six " + sink.Sentinel

// ask is the user asking, from the reply sheet of the contact's message in the open chat viewed in the Space keyed
// spaceKey ("" for All), for options from words.
func (p *phone) ask(t *testing.T, spaceKey string) (*corev1.AskResponse, error) {
	key := p.messageRow.Load()
	if key == nil {
		t.Fatal("the open chat drew no row of the contact's message to ask about")
	}
	return p.core.Services.Suggestion.Ask(t.Context(), &corev1.AskRequest{ChatKey: chat, MessageKey: *key,
		SpaceKey: spaceKey, Words: words})
}

// expectAsk returns the server taking an Ask for the contact's message, with its words and the user's, in the Space,
// answered by answer.
func expectAsk(answer stub.Response) stub.Exchange {
	return backend.ExpectAsk(func(req *apiv1.AskRequest) error {
		target := req.GetTarget()
		if req.GetSpaceId() != space || req.GetChatKey() != chat || target.GetId() != message ||
			len(target.GetParts()) != 1 || target.GetParts()[0].GetText() == "" || req.GetWords() != words {
			return errors.New("not an Ask for the contact's message, with its words and the user's, in the chat's Space")
		}
		return nil
	}, answer)
}

// Ask sends the message with the user's words to the Space the chat is viewed in and answers the options to the caller
// alone, with the Space's name: the phone keeps nothing of them, the row draws none of them, and no word of the ask or
// its answer reaches core.sqlite or its WAL (C104).
func TestAnAskAnswersItsOptionsToTheCallerAlone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p, _ := openWithMiss(t, expectGenerate(t, message, "", 0))
		answer, err := backend.AnswerAsk(&apiv1.AskResponse{Options: []*apiv1.SuggestionOption{{Text: option,
			MemoryIds: []string{"8c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f"}}}})
		if err != nil {
			t.Fatal(err)
		}
		p.server.Restart(stub.New(t, expectAsk(answer)))
		res, err := p.ask(t, "")
		want := &corev1.AskResponse{Answer: &corev1.AskResponse_Options_{Options: &corev1.AskResponse_Options{
			Options: []*corev1.ReplyOption{{Text: option, MemoryCount: 1, SpaceName: "Work"}}}}}
		if err != nil || !proto.Equal(res, want) {
			t.Fatalf("Ask = %v, %v; want the option, from one memory of the Space", res, err)
		}
		if _, options := p.readReplies(t); len(options) != 0 {
			t.Errorf("after the Ask the core holds the options %v; want none", options)
		}
		if drawn := p.readDrawnOptions(t); len(drawn) != 0 {
			t.Errorf("after the Ask the message draws %v; want a plain message", drawn)
		}
		if p.holdsOptionWords(t) {
			t.Error("core.sqlite or its WAL holds a word of the Ask or its answer")
		}
	})
}

// The server's quota refusal of an Ask (ResourceExhausted, with the time to the period's end in Retry-After) answers
// that the Space's month is spent, with when its period ends, so the sheet reads no error (BI-4, C134).
func TestAnAskInASpentMonthAnswersMonthSpentWithThePeriodsEnd(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p, _ := openWithMiss(t, expectGenerate(t, message, "", 0))
		untilEnd := 72 * time.Hour
		refused, err := backend.RefuseMonthSpent(untilEnd)
		if err != nil {
			t.Fatal(err)
		}
		p.server.Restart(stub.New(t, expectAsk(refused)))
		res, err := p.ask(t, "")
		if err != nil || !res.GetMonthSpent().GetPeriodEndsAt().AsTime().Equal(time.Now().Add(untilEnd)) {
			t.Fatalf("Ask = %v, %v; want the month spent until its period ends in %v", res, err, untilEnd)
		}
	})
}

// Any other refusal of an Ask is its error, and never carries the words; a ResourceExhausted that names no period's
// end is no month spent. A refusal of the chat (PermissionDenied) reads the state again first, as Get's does, and a
// state that still shares the chat leaves it the Ask's error.
func TestAnAskRefusedOtherwiseFailsWithoutItsWords(t *testing.T) {
	t.Parallel()
	for name, code := range map[string]connect.Code{
		"the server down":                       connect.CodeUnavailable,
		"the chat refused, the state unchanged": connect.CodePermissionDenied,
		"exhausted with no end named":           connect.CodeResourceExhausted,
		"the message not flagged on the server": connect.CodeFailedPrecondition,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				p, _ := openWithMiss(t, expectGenerate(t, message, "", 0))
				refused, err := backend.RefuseSuggestions(code)
				if err != nil {
					t.Fatal(err)
				}
				exchanges := []stub.Exchange{expectAsk(refused)}
				if code == connect.CodePermissionDenied {
					exchanges = append(exchanges, answerState(t, derivePaidETag(t), nil))
				}
				p.server.Restart(stub.New(t, exchanges...))
				res, err := p.ask(t, "")
				if connect.CodeOf(err) != code || res != nil {
					t.Fatalf("Ask = %v, %v; want the refusal's %v", res, err, code)
				}
				if _, found := sink.FindSentinel(err.Error()); found {
					t.Error("the Ask's error carries the words")
				}
			})
		})
	}
}

// An Ask from a view whose Space the held state shows unpaid, or that no longer holds the chat, sends nothing (SP-8,
// C153) and answers why; the strict stub fails any call the core sends.
func TestAnAskWithNoPaidSpaceSendsNothing(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		state *apiv1.GetStateResponse
		view  string
		want  *corev1.AskResponse
	}{
		"All, its Space lapsed": {state: makeState(2, &apiv1.Space{Id: space, Name: "Work", Chats: []string{chat}}),
			want: &corev1.AskResponse{Answer: &corev1.AskResponse_Unpaid_{Unpaid: &corev1.AskResponse_Unpaid{}}}},
		"a lapsed Space": {state: makeState(2, &apiv1.Space{Id: space, Name: "Work", Chats: []string{chat}}),
			view: space,
			want: &corev1.AskResponse{Answer: &corev1.AskResponse_Unpaid_{Unpaid: &corev1.AskResponse_Unpaid{}}}},
		"a Space that no longer holds the chat": {state: makeState(2, &apiv1.Space{Id: space, Name: "Work",
			Entitlement: &apiv1.Entitlement{}}), view: space,
			want: &corev1.AskResponse{Answer: &corev1.AskResponse_Unshared_{Unshared: &corev1.AskResponse_Unshared{}}}},
		"All, in no Space": {state: makeState(2),
			want: &corev1.AskResponse{Answer: &corev1.AskResponse_Unshared_{Unshared: &corev1.AskResponse_Unshared{}}}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				p, _ := openWithMiss(t, expectGenerate(t, message, "", 0))
				p.server.Restart(stub.New(t, answerState(t, derivePaidETag(t), tc.state)))
				p.ring(t)
				p.server.Restart(stub.New(t))
				if res, err := p.ask(t, tc.view); err != nil || !proto.Equal(res, tc.want) {
					t.Errorf("Ask = %v, %v; want %v", res, err, tc.want)
				}
			})
		})
	}
}

// An Ask about a message the user has since replied to sends nothing and answers no options, as the server answers a
// change that raced it: the reply answered the message.
func TestAnAskAboutAnAnsweredMessageSendsNothing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p, _ := openWithMiss(t, expectGenerate(t, message, "", 0))
		p.server.Restart(stub.New(t))
		p.replyElsewhere(t)
		res, err := p.ask(t, "")
		if err != nil || res.GetOptions() == nil || len(res.GetOptions().GetOptions()) != 0 {
			t.Errorf("Ask = %v, %v; want no options and nothing sent", res, err)
		}
	})
}

// An Ask about a message the server never flagged as needing a reply sends nothing and answers no options: the server
// refuses an unflagged message before it makes any, so the message, its context and the words would cross for a
// refusal that was certain (C21). The strict stub fails any call the core sends.
func TestAnAskAboutAnUnflaggedMessageSendsNothing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p := startPhone(t)
		p.server.Restart(stub.New(t, answerSignOut(t), answerState(t, "", makeState(1, makePaidSpace())),
			answerUpload(t)))
		p.receive(t)
		p.enterForeground(t)
		p.server.Restart(stub.New(t, expectGet(t, answerFlags(), 0)))
		p.open(t)
		p.server.Restart(stub.New(t))
		res, err := p.ask(t, "")
		if err != nil || res.GetOptions() == nil || len(res.GetOptions().GetOptions()) != 0 {
			t.Errorf("Ask = %v, %v; want no options and nothing sent", res, err)
		}
	})
}

// An Ask refused as the chat no longer shared (PermissionDenied) reads the state again, as Get and Generate do, and a
// state whose Space no longer holds the chat answers Unshared: the held state was behind the server's, and the sheet
// ends rather than offering an Ask for a chat its Space has left (C12).
func TestAnAskRefusedForAChatNoLongerSharedReadsTheStateAndAnswersUnshared(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		p, _ := openWithMiss(t, expectGenerate(t, message, "", 0))
		refused, err := backend.RefuseSuggestions(connect.CodePermissionDenied)
		if err != nil {
			t.Fatal(err)
		}
		p.server.Restart(stub.New(t, expectAsk(refused), answerState(t, derivePaidETag(t),
			makeState(2, &apiv1.Space{Id: space, Name: "Work", Entitlement: &apiv1.Entitlement{}}))))
		res, err := p.ask(t, "")
		want := &corev1.AskResponse{Answer: &corev1.AskResponse_Unshared_{Unshared: &corev1.AskResponse_Unshared{}}}
		if err != nil || !proto.Equal(res, want) {
			t.Errorf("Ask = %v, %v; want Unshared once the state no longer holds the chat", res, err)
		}
	})
}
