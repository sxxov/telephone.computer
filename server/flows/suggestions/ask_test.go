package suggestions_test

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/harness/handler"
	"telephone.computer/server/harness/openai"
	"telephone.computer/server/ingest"
	"telephone.computer/server/reply"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
)

// What Ana asks the question's reply to do, in her own words; and the option the model writes from them, citing the
// memory the answer's first search showed. Each holds the sentinel, so a log that quotes one fails the test.
const words = "Say yes, but after six. " + sink.Sentinel

var afterSix = openai.ReplyOption{Text: "Yes, after six! " + sink.Sentinel, Memories: []string{"m1"}}

// calledAsk is the log line of an Ask that answered.
var calledAsk = `"msg":"call","procedure":"` + apiv1connect.SuggestionServiceAskProcedure + `"`

// buildAsk is the member's Ask for the question in words, with Generate's bundle.
func buildAsk(m member, words string) *apiv1.AskRequest {
	g := buildGenerate(m)
	return &apiv1.AskRequest{SpaceId: g.GetSpaceId(), ChatKey: g.GetChatKey(), Target: g.GetTarget(),
		Context: g.GetContext(), Participants: g.GetParticipants(), Self: g.GetSelf(), Words: words}
}

// ask is the member's Ask for the question, in words: the texts of its options and the memory ids each cites.
func ask(ctx context.Context, m member, words string) ([]string, [][]string, error) {
	res, err := m.replies.Ask(ctx, buildAsk(m, words))
	texts, memories := readOptions(res.GetOptions())
	return texts, memories, err
}

// startAsk starts Ana's Ask, in words, and returns once the model's held call, taken, has taken it: the channel
// answers the texts of its options once it ends. An Ask that ends before fails the test.
func startAsk(t *testing.T, r room, taken <-chan struct{}) <-chan []string {
	answered := make(chan []string, 1)
	go func() {
		texts, _, err := ask(t.Context(), r.ana, words)
		if err != nil {
			t.Error(err)
		}
		answered <- texts
	}()
	select {
	case <-taken:
	case texts := <-answered:
		t.Fatalf("Ana's Ask answered %d options before the model's held call", len(texts))
	}
	return answered
}

// countRows is the cache's rows, valid or not.
func countRows(t *testing.T, r room) int {
	n, err := handler.CountCacheRows(t.Context(), r.control)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// checkAskLog waits for line and more, then checks that the server's log holds neither the sentinel, which every word,
// query, memory and option holds, nor any run of the words' digest as long as sink's window.
func checkAskLog(t *testing.T, r room, line string, more ...string) {
	sink.Clean(t, r.log, line, more...)
	digest, log := ingest.HashAsk(sensitive.NewText(words)), r.log.String()
	for i := 0; i+12 <= len(digest); i++ {
		if strings.Contains(log, digest[i:i+12]) {
			t.Errorf("the log holds the words' digest from its byte %d", i)
			return
		}
	}
}

// An Ask's options reach the asker alone. Ana's Ask answers the model's option, written from her words and citing
// Ben's memory, and writes no row: her Get and Ben's answer the question with no option. Once her Generate has made
// the Space's option, her next Ask answers hers again, and the cache still holds that one row, which both members'
// Gets still answer.
func TestAnAsksOptionsReachTheAskerAlone(t *testing.T) {
	t.Parallel()
	r := startRoom(t, false, slices.Concat(openai.AnswerAskReplyOptions(t, words, query, afterSix),
		openai.AnswerReplyOptions(t, query, saturday), openai.AnswerAskReplyOptions(t, words, query, afterSix)))
	checkAsk := func(call string) {
		texts, memories, err := ask(t.Context(), r.ana, words)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(texts, []string{afterSix.Text}) || !slices.Equal(memories[0], []string{r.memory}) {
			t.Errorf("%s answers %d options; want the model's one, citing Ben's memory", call, len(texts))
		}
	}
	checkAsk("Ana's Ask")
	if n := countRows(t, r); n != 0 {
		t.Errorf("the cache holds %d rows after Ana's Ask; want none", n)
	}
	for _, m := range []member{r.ana, r.ben} {
		if flagged, texts := readFlagged(t, m); !slices.Equal(flagged, []string{question}) || len(texts) != 0 {
			t.Errorf("%s's Get answers %d flagged messages, %d options; want the question, with none", m.id,
				len(flagged), len(texts))
		}
	}
	if texts, _, err := generate(t.Context(), r.ana); err != nil || !slices.Equal(texts, []string{saturday.Text}) {
		t.Fatalf("Ana's Generate answers %d options, %v; want the model's one", len(texts), err)
	}
	checkAsk("Ana's next Ask")
	if n := countRows(t, r); n != 1 {
		t.Errorf("the cache holds %d rows after Ana's next Ask; want the generation's one", n)
	}
	for _, m := range []member{r.ana, r.ben} {
		if _, texts := readFlagged(t, m); !slices.Equal(texts, []string{saturday.Text}) {
			t.Errorf("%s's Get answers %d options; want the generation's one", m.id, len(texts))
		}
	}
	checkAskLog(t, r, calledAsk, calledGenerate)
}

// Another member's Ask of the same words never joins the asker's. While the model writes Ana's options, Ben's Ask for
// the question, in her words, runs his own answer and gets its option; Ana's, once released, gets hers.
func TestAnotherMembersAskOfTheSameWordsRunsItsOwnAnswer(t *testing.T) {
	t.Parallel()
	taken, release := make(chan struct{}), make(chan struct{})
	bens := openai.ReplyOption{Text: "Yes, after six, says Ben. " + sink.Sentinel}
	r := startRoom(t, false, slices.Concat(openai.AnswerAskSearch(t, 0, words, query),
		[]stub.Exchange{stub.NotifyTaken(stub.HoldUntil(openai.AnswerAskOptions(t, 1, words, afterSix), release), taken)},
		openai.AnswerAskReplyOptions(t, words, query, bens)))
	answered := startAsk(t, r, taken)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	if texts, _, err := ask(ctx, r.ben, words); err != nil || !slices.Equal(texts, []string{bens.Text}) {
		t.Errorf("Ben's Ask, while Ana's was held, answers %d options, %v; want his own answer's one", len(texts),
			connect.CodeOf(err))
	}
	close(release)
	if texts := <-answered; !slices.Equal(texts, []string{afterSix.Text}) {
		t.Errorf("Ana's Ask answers %d options; want her answer's one", len(texts))
	}
	if n := countRows(t, r); n != 0 {
		t.Errorf("the cache holds %d rows; want none", n)
	}
	checkAskLog(t, r, calledAsk)
}

// The asker's retry of an Ask joins the answer in flight. While the model writes Ana's options, her second Ask of the
// same words, whose call ends first, waits on that answer: the stub answers one Ask, so a second run fails the test.
// The retry's server side outlives its client's deadline, which started first, so once the answer is released it
// may end as a refusal or with the answer: the log check waits only for the line of Ana's first Ask.
func TestARetriedAskJoinsTheAnswerInFlight(t *testing.T) {
	t.Parallel()
	taken, release := make(chan struct{}), make(chan struct{})
	r := startRoom(t, false, append(openai.AnswerAskSearch(t, 0, words, query),
		stub.NotifyTaken(stub.HoldUntil(openai.AnswerAskOptions(t, 1, words, afterSix), release), taken)))
	answered := startAsk(t, r, taken)
	ctx, cancel := context.WithTimeout(t.Context(), 500*time.Millisecond)
	defer cancel()
	if _, _, err := ask(ctx, r.ana, words); connect.CodeOf(err) != connect.CodeDeadlineExceeded {
		t.Fatalf("Ana's retry, while her Ask was held, ended with %v; want its deadline", connect.CodeOf(err))
	}
	close(release)
	if texts := <-answered; !slices.Equal(texts, []string{afterSix.Text}) {
		t.Errorf("Ana's Ask answers %d options; want the answer's one", len(texts))
	}
	checkAskLog(t, r, calledAsk)
}

// An Ask is refused before any model call, by the stub's lack of one, for a chat the Space does not share with the
// caller, Ben's once he unassigns it, and for a target no member's window flagged.
func TestAnAskIsRefusedBeforeAnyModelCall(t *testing.T) {
	t.Parallel()
	r := startRoom(t, true, nil)
	unassignBens(t, r)
	if _, _, err := ask(t.Context(), r.ben, words); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("Ben's Ask for his unassigned copy ends with %v; want PermissionDenied", connect.CodeOf(err))
	}
	req := buildAsk(r.ana, words)
	req.Target = buildMessage(unflagged, aisha, asked, 31)
	if _, err := r.ana.replies.Ask(t.Context(), req); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("Ana's Ask for an unflagged message ends with %v; want FailedPrecondition", connect.CodeOf(err))
	}
	checkAskLog(t, r, `"msg":"call refused","procedure":"`+apiv1connect.SuggestionServiceAskProcedure+`"`)
}

// A change between two of an Ask's searches answers no option: Ben's memory, which the first search showed, deleted
// or its chat unassigned, or the chat Ana asked from unassigned, before the second. The Ask's check keeps the epoch
// each chat had at its first read, never the second's, and decides the grant of every chat again at its end.
func TestAChangeBetweenTwoOfAnAsksSearchesAnswersNoOption(t *testing.T) {
	t.Parallel()
	for name, change := range map[string]trigger{
		"a delete of the memory":           deleteBens,
		"an unassign of the memory's chat": unassignBens,
		"an unassign of the asker's chat":  unassignAnas,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			taken, release := make(chan struct{}), make(chan struct{})
			again := openai.AnswerAskSearch(t, 1, words, "Sunday plans "+sink.Sentinel)
			again[0] = stub.NotifyTaken(stub.HoldUntil(again[0], release), taken)
			r := startRoom(t, false, slices.Concat(openai.AnswerAskSearch(t, 0, words, query), again,
				[]stub.Exchange{openai.AnswerAskOptions(t, 2, words, afterSix)}))
			answered := startAsk(t, r, taken)
			change(t, r)
			close(release)
			if texts := <-answered; len(texts) != 0 {
				t.Fatalf("Ana's Ask answers %d options after the change; want none", len(texts))
			}
			if n := countRows(t, r); n != 0 {
				t.Errorf("the cache holds %d rows; want none", n)
			}
			checkAskLog(t, r, sink.FormatLine(slog.LevelInfo, reply.NotAnswered))
		})
	}
}
