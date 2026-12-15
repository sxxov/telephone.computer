package suggestions_test

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/harness/handler"
	"telephone.computer/server/harness/host"
	"telephone.computer/server/harness/openai"
	"telephone.computer/server/reply"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
)

// The group's other messages: Aisha's fact, stated before the question, which Ben's copy remembers; a message of hers
// before it, which a generation reads as context; and another of hers no window flagged.
const (
	fact      = group + ":100000000000001@lid:3EB0A1B2C3D4E5F7"
	before    = group + ":100000000000001@lid:3EB0A1B2C3D4E5F8"
	unflagged = group + ":100000000000001@lid:3EB0A1B2C3D4E5F9"
)

// What the room's windows say, and the model's query when a generation searches. Each holds the sentinel, so a log
// that quotes one fails the test.
const (
	asked      = "Are you free on Saturday? " + sink.Sentinel
	stated     = "I am free every Saturday. " + sink.Sentinel
	remembered = "Aisha is free on Saturdays. " + sink.Sentinel
	query      = "Saturday plans " + sink.Sentinel
)

// room is a Space Ana and Ben are in, each with their copy of the group assigned, served at url over control and
// logging to log, and the id of Ben's memory of Aisha's fact, if he has one.
type room struct {
	url      string
	control  *database.File
	log      *sink.Writer
	ana, ben member
	memory   string
}

// startRoom boots the server, whose model the stub answers with generation, then the room's windows, then more, in
// that order of precedence, and starts the room: Ana and Ben join the Space, Ben's window of Aisha's fact makes his
// memory of it unless forgetful, and Ana's window of the question flags it.
func startRoom(t *testing.T, forgetful bool, generation []stub.Exchange, more ...stub.Exchange) room {
	exchanges := slices.Clone(generation)
	if !forgetful {
		exchanges = append(exchanges, openai.AnswerMemory(t, stated, remembered, nil)...)
	}
	exchanges = slices.Concat(exchanges, openai.AnswerMemory(t, asked, "", nil), more)
	r := room{log: sink.New(t)}
	r.url, r.control = host.BootMux(t, stub.New(t, exchanges...), logging.New(r.log))
	r.ana, r.ben = signIn(t, r.url, "ana"), signIn(t, r.url, "ben")
	joinSpace(t, r.ana, r.ben)
	if !forgetful {
		uploadWindow(t, r.ben, buildWindow(r.ben, apiv1.WindowKind_WINDOW_KIND_LIVE, buildMessage(fact, aisha, stated, 0)))
		r.memory = readMemory(t, r)
	}
	if flagged := upload(t, r.ana, asked); !slices.Equal(flagged, []string{question}) {
		t.Fatalf("Ana's window flags %d messages; want the question", len(flagged))
	}
	return r
}

// buildGenerate is the member's call for the options of the question, which reads Aisha's message before it.
func buildGenerate(m member) *apiv1.GenerateRequest {
	return &apiv1.GenerateRequest{SpaceId: space, ChatKey: m.chat, Target: buildMessage(question, aisha, asked, 30),
		Context:      []*apiv1.WindowMessage{buildMessage(before, aisha, "Hi! "+sink.Sentinel, 29)},
		Participants: []*apiv1.Participant{{Id: aisha, Name: "Aisha"}, {Id: me, Name: "Daniel"}}, Self: []string{me}}
}

// generate is the member's Generate for the question: the texts of its options and the memory ids each cites.
func generate(ctx context.Context, m member) ([]string, [][]string, error) {
	res, err := m.replies.Generate(ctx, buildGenerate(m))
	texts, memories := readOptions(res.GetOptions())
	return texts, memories, err
}

// readFlagged is the member's Get for the question and the unflagged message: the flagged messages' ids, and the
// texts of the question's options.
func readFlagged(t *testing.T, m member) (flagged, texts []string) {
	res, err := m.replies.Get(t.Context(), &apiv1.SuggestionServiceGetRequest{SpaceId: space, ChatKey: m.chat,
		MessageIds: []string{question, unflagged}})
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range res.GetMessages() {
		flagged = append(flagged, f.GetId())
		if f.GetId() == question {
			texts, _ = readOptions(f.GetOptions())
		}
	}
	return flagged, texts
}

// readOptions is options' texts and the memory ids each cites.
func readOptions(options []*apiv1.SuggestionOption) (texts []string, memories [][]string) {
	for _, o := range options {
		texts = append(texts, o.GetText())
		memories = append(memories, o.GetMemoryIds())
	}
	return texts, memories
}

// readMemory is the id of Ben's memory of Aisha's fact.
func readMemory(t *testing.T, r room) string {
	res, err := r.ben.memories.BySources(t.Context(), &apiv1.BySourcesRequest{ChatKey: r.ben.chat,
		MessageIds: []string{fact}})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.GetMemories()) != 1 {
		t.Fatalf("Ben's copy holds %d memories of the fact; want one", len(res.GetMemories()))
	}
	return res.GetMemories()[0].GetId()
}

// countRows is how many rows the suggestion cache holds.
func countRows(t *testing.T, control *database.File) int {
	var rows int
	if err := control.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM suggestion_cache").Scan(&rows)
	}); err != nil {
		t.Fatal(err)
	}
	return rows
}

// The option the model writes, citing the memory the answer's first search showed.
var saturday = openai.ReplyOption{Text: "Saturday works! " + sink.Sentinel, Memories: []string{"m1"}}

// calledGenerate is the log line of a Generate that answered.
var calledGenerate = `"msg":"call","procedure":"` + apiv1connect.SuggestionServiceGenerateProcedure + `"`

// A miss is generated once and every member reads it. Ana's Generate misses: the model searches the Space, which shows
// it Ben's memory of Aisha's fact, and writes one option citing it. Her next Generate answers it from the cache with no
// model call, and Ben's Get of his own copy, which no window of his flagged, answers it as well.
func TestAMissIsGeneratedOnceAndEveryMemberReadsIt(t *testing.T) {
	t.Parallel()
	r := startRoom(t, false, openai.AnswerReplyOptions(t, query, saturday))
	for _, call := range []string{"the miss", "the hit"} {
		texts, memories, err := generate(t.Context(), r.ana)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(texts, []string{saturday.Text}) || !slices.Equal(memories[0], []string{r.memory}) {
			t.Errorf("%s answers %d options; want the model's one, citing Ben's memory", call, len(texts))
		}
	}
	flagged, texts := readFlagged(t, r.ben)
	if !slices.Equal(flagged, []string{question}) || !slices.Equal(texts, []string{saturday.Text}) {
		t.Errorf("Ben's Get answers %d flagged messages, %d options; want the question, with Ana's option",
			len(flagged), len(texts))
	}
	sink.Clean(t, r.log, calledGenerate)
}

// Members asking at once join one generation. While the model writes Ana's options, Ben's Generate, whose call ends
// first, waits on her run and leaves it running: the stub answers one generation, so a second run fails the test.
// Ben's next Generate and both members' Gets then answer the one run's option.
func TestMembersAskingAtOnceJoinOneGeneration(t *testing.T) {
	t.Parallel()
	taken, release := make(chan struct{}), make(chan struct{})
	r := startRoom(t, false, append(openai.AnswerSearch(t, 0, query),
		stub.NotifyTaken(stub.HoldUntil(openai.AnswerOptions(t, 1, saturday), release), taken)))
	answered := make(chan error, 1)
	go func() {
		texts, _, err := generate(t.Context(), r.ana)
		if err == nil && !slices.Equal(texts, []string{saturday.Text}) {
			err = errors.New("Ana's Generate answers another option than the run's")
		}
		answered <- err
	}()
	select {
	case <-taken:
	case err := <-answered:
		t.Fatalf("Ana's Generate ended with %v before the model's held call", connect.CodeOf(err))
	}
	ctx, cancel := context.WithTimeout(t.Context(), 500*time.Millisecond)
	defer cancel()
	if _, _, err := generate(ctx, r.ben); connect.CodeOf(err) != connect.CodeDeadlineExceeded {
		t.Fatalf("Ben's Generate, while Ana's run was held, ended with %v; want its deadline", connect.CodeOf(err))
	}
	close(release)
	if err := <-answered; err != nil {
		t.Error(err)
	}
	if texts, _, err := generate(t.Context(), r.ben); err != nil || !slices.Equal(texts, []string{saturday.Text}) {
		t.Errorf("Ben's next Generate answers %d options, %v; want the run's one", len(texts), err)
	}
	for _, m := range []member{r.ana, r.ben} {
		if _, texts := readFlagged(t, m); !slices.Equal(texts, []string{saturday.Text}) {
			t.Errorf("%s's Get answers %d options; want the run's one", m.id, len(texts))
		}
	}
	sink.Clean(t, r.log, calledGenerate, `"msg":"call refused","procedure":"`+
		apiv1connect.SuggestionServiceGenerateProcedure+`"`)
}

// A Generate is refused before any model call, by the stub's lack of one, for a chat the Space does not share with the
// caller, Ben's once he unassigns it, and for a target no member's window flagged.
func TestAGenerateIsRefusedBeforeAnyModelCall(t *testing.T) {
	t.Parallel()
	r := startRoom(t, true, nil)
	if _, err := r.ben.spaces.Unassign(t.Context(), &apiv1.SpaceServiceUnassignRequest{SpaceId: space,
		Chats: &apiv1.Chats{Keys: []string{r.ben.chat}}}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := generate(t.Context(), r.ben); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("Ben's Generate for his unassigned copy ends with %v; want PermissionDenied", connect.CodeOf(err))
	}
	req := buildGenerate(r.ana)
	req.Target = buildMessage(unflagged, aisha, asked, 31)
	if _, err := r.ana.replies.Generate(t.Context(), req); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("Ana's Generate for an unflagged message ends with %v; want FailedPrecondition", connect.CodeOf(err))
	}
	if flagged, _ := readFlagged(t, r.ana); !slices.Equal(flagged, []string{question}) {
		t.Errorf("Ana's Get answers %d flagged messages; want the question alone", len(flagged))
	}
	sink.Clean(t, r.log, `"msg":"call refused","procedure":"`+apiv1connect.SuggestionServiceGenerateProcedure+`"`)
}

// trigger is a change of RFC §7.6, made in the room while a generation waits on the model.
type trigger func(t *testing.T, r room)

// unassignBens has Ben unassign his copy of the group.
func unassignBens(t *testing.T, r room) {
	if _, err := r.ben.spaces.Unassign(t.Context(), &apiv1.SpaceServiceUnassignRequest{SpaceId: space,
		Chats: &apiv1.Chats{Keys: []string{r.ben.chat}}}); err != nil {
		t.Error(err)
	}
}

// deleteBens has Ben delete his memory.
func deleteBens(t *testing.T, r room) {
	if _, err := r.ben.memories.Delete(t.Context(), &apiv1.MemoryServiceDeleteRequest{Id: r.memory}); err != nil {
		t.Error(err)
	}
}

// Each trigger of RFC §7.6, run while the model writes Ana's options, after the answer's search, leaves no option:
// the answer's write is refused, so the cache holds no row and both Ana's Generate and her Get answer none.
func TestEachTriggerDuringAGenerationLeavesNoOptions(t *testing.T) {
	t.Parallel()
	const edited = "I am free every Sunday. " + sink.Sentinel
	for name, tc := range map[string]struct {
		// answers are the model's answers to the windows the trigger uploads.
		answers func(t testing.TB) []stub.Exchange
		trigger trigger
	}{
		"a delete of the memory": {trigger: deleteBens},
		"a supersession of the memory": {
			answers: func(t testing.TB) []stub.Exchange {
				return openai.AnswerMemory(t, edited, "Aisha is free on Sundays. "+sink.Sentinel, nil, "m1")
			},
			trigger: func(t *testing.T, r room) {
				uploadWindow(t, r.ben, buildWindow(r.ben, apiv1.WindowKind_WINDOW_KIND_LIVE,
					buildMessage(unflagged, aisha, edited, 31)))
			}},
		"a delete of the memory's source": {trigger: func(t *testing.T, r room) {
			if _, err := r.ben.chats.DeleteSource(t.Context(), &apiv1.DeleteSourceRequest{ChatKey: r.ben.chat,
				MessageIds: []string{fact}}); err != nil {
				t.Error(err)
			}
		}},
		"an edit of the memory's source": {
			answers: func(t testing.TB) []stub.Exchange { return openai.AnswerMemory(t, edited, "", nil) },
			trigger: func(t *testing.T, r room) {
				m := buildMessage(fact, aisha, edited, 0)
				m.Revision = "1764925260000"
				uploadWindow(t, r.ben, buildWindow(r.ben, apiv1.WindowKind_WINDOW_KIND_LIVE, m))
			}},
		"a real reply": {
			answers: func(t testing.TB) []stub.Exchange { return openai.AnswerOwn(t, "Sure! "+sink.Sentinel) },
			trigger: func(t *testing.T, r room) {
				m := buildMessage(unflagged, me, "Sure! "+sink.Sentinel, 31)
				m.ReplyTo = question
				uploadWindow(t, r.ana, buildWindow(r.ana, apiv1.WindowKind_WINDOW_KIND_LIVE, m))
			}},
		"an edit of the target": {
			answers: func(t testing.TB) []stub.Exchange { return openai.AnswerNoReply(t, edited) },
			trigger: func(t *testing.T, r room) {
				m := buildMessage(question, aisha, edited, 30)
				m.Revision = "1764927060000"
				uploadWindow(t, r.ana, buildWindow(r.ana, apiv1.WindowKind_WINDOW_KIND_LIVE, m))
			}},
		"a delete of the target": {trigger: func(t *testing.T, r room) {
			if _, err := r.ana.chats.DeleteSource(t.Context(), &apiv1.DeleteSourceRequest{ChatKey: r.ana.chat,
				MessageIds: []string{question}}); err != nil {
				t.Error(err)
			}
		}},
		"an unassign of the memory's chat": {trigger: unassignBens},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			taken, release := make(chan struct{}), make(chan struct{})
			var more []stub.Exchange
			if tc.answers != nil {
				more = tc.answers(t)
			}
			r := startRoom(t, false, append(openai.AnswerSearch(t, 0, query),
				stub.NotifyTaken(stub.HoldUntil(openai.AnswerOptions(t, 1, saturday), release), taken)), more...)
			checkRaced(t, r, taken, release, tc.trigger)
		})
	}
}

// Ben's memory, which the answer's first search showed, changing before its second search leaves no option: the
// answer keeps the epoch of Ben's chat its first search read, never the second's, so its write is refused.
func TestAChangeBetweenTwoSearchesLeavesNoOptions(t *testing.T) {
	t.Parallel()
	for name, change := range map[string]trigger{
		"a delete of the memory":           deleteBens,
		"an unassign of the memory's chat": unassignBens,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			taken, release := make(chan struct{}), make(chan struct{})
			again := openai.AnswerSearch(t, 1, "Sunday plans "+sink.Sentinel)
			again[0] = stub.NotifyTaken(stub.HoldUntil(again[0], release), taken)
			r := startRoom(t, false, slices.Concat(openai.AnswerSearch(t, 0, query), again,
				[]stub.Exchange{openai.AnswerOptions(t, 2, saturday)}))
			checkRaced(t, r, taken, release, change)
		})
	}
}

// An answer that showed no memory depends on the asker's chat alone: Ana unassigning it, or deleting the message the
// answer read before the target, while the model writes her options, leaves no option.
func TestAnAnswerOfNoMemoryDependsOnTheAskersChat(t *testing.T) {
	t.Parallel()
	for name, change := range map[string]trigger{
		"an unassign of the asker's chat": func(t *testing.T, r room) {
			if _, err := r.ana.spaces.Unassign(t.Context(), &apiv1.SpaceServiceUnassignRequest{SpaceId: space,
				Chats: &apiv1.Chats{Keys: []string{r.ana.chat}}}); err != nil {
				t.Error(err)
			}
		},
		"a delete of a message the answer read": func(t *testing.T, r room) {
			if _, err := r.ana.chats.DeleteSource(t.Context(), &apiv1.DeleteSourceRequest{ChatKey: r.ana.chat,
				MessageIds: []string{before}}); err != nil {
				t.Error(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			taken, release := make(chan struct{}), make(chan struct{})
			uncited := openai.ReplyOption{Text: saturday.Text}
			r := startRoom(t, true, append(openai.AnswerSearch(t, 0, query),
				stub.NotifyTaken(stub.HoldUntil(openai.AnswerOptions(t, 1, uncited), release), taken)))
			checkRaced(t, r, taken, release, change)
		})
	}
}

// checkRaced makes change once Ana's Generate waits on the model's held call, taken, then releases it, and checks that
// the answer's write was refused: the server logs NotKept, the cache holds no row, and Ana's Generate and Get answer no
// option, or refuse her once she unassigned her copy.
func checkRaced(t *testing.T, r room, taken <-chan struct{}, release chan<- struct{}, change trigger) {
	type answer struct {
		texts []string
		err   error
	}
	answered := make(chan answer, 1)
	go func() {
		texts, _, err := generate(t.Context(), r.ana)
		answered <- answer{texts, err}
	}()
	var a answer
	select {
	case <-taken:
		change(t, r)
		close(release)
		a = <-answered
	case a = <-answered:
		t.Fatalf("Ana's Generate ended with %v before the model's held call", connect.CodeOf(a.err))
	}
	if rows := countRows(t, r.control); rows != 0 {
		t.Fatalf("the cache holds %d rows after the change raced the answer; want none", rows)
	}
	if a.err != nil || len(a.texts) != 0 {
		t.Errorf("Ana's Generate answers %d options, %v; want none", len(a.texts), connect.CodeOf(a.err))
	}
	res, err := r.ana.replies.Get(t.Context(), &apiv1.SuggestionServiceGetRequest{SpaceId: space, ChatKey: r.ana.chat,
		MessageIds: []string{question}})
	for _, f := range res.GetMessages() {
		if len(f.GetOptions()) != 0 {
			t.Errorf("Ana's Get answers %d options; want none", len(f.GetOptions()))
		}
	}
	if err != nil && connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Error(err)
	}
	sink.Clean(t, r.log, sink.FormatLine(slog.LevelInfo, reply.NotKept))
}

// A lapsed Space's unassign deletes only the options of the unassigned chat. Ben has a second chat assigned, whose
// memory about Saturday Ana's answer for a second message of Aisha's shows, before his copy of the group remembers
// anything; the question's answer then shows his memory of the fact too. The Space lapses and Ben unassigns his copy
// of the group: once it is paid for again, Ana's Get answers the second message's options, which came from his chat
// still assigned, and none of the question's.
func TestALapsedSpacesUnassignKeepsTheOptionsOfTheChatsStillAssigned(t *testing.T) {
	t.Parallel()
	const (
		second  = group + ":100000000000001@lid:3EB0A1B2C3D4E5FA"
		said    = "And on Sunday? " + sink.Sentinel
		other   = "120363000000000002@g.us"
		picnic  = "120363000000000002@g.us:100000000000001@lid:3EB0A1B2C3D4E5FB"
		planned = "Saturday plans: a picnic. " + sink.Sentinel
	)
	alone := openai.ReplyOption{Text: "Sunday too! " + sink.Sentinel, Memories: []string{"m1"}}
	log := sink.New(t)
	url, control := host.BootMux(t, stub.New(t, slices.Concat(openai.AnswerReplyOptions(t, query, alone),
		openai.AnswerMemory(t, asked, "", nil), openai.AnswerMemory(t, said, "", nil),
		openai.AnswerMemory(t, planned, "Aisha plans a Saturday picnic. "+sink.Sentinel, nil),
		openai.AnswerMemory(t, stated, remembered, nil), openai.AnswerReplyOptions(t, query, saturday))...),
		logging.New(log))
	ana, ben := signIn(t, url, "ana"), signIn(t, url, "ben")
	joinSpace(t, ana, ben)
	elsewhere := ben
	elsewhere.chat = canon.FormatChatKey("whatsapp", "ben", other)
	if _, err := ben.chats.RegisterChats(t.Context(), &apiv1.RegisterChatsRequest{Chats: []*apiv1.RegisteredChat{{
		ChatKey: elsewhere.chat, CanonicalId: canon.FormatCanonicalID("whatsapp", "ben", other, true),
	}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := ben.spaces.Assign(t.Context(), &apiv1.SpaceServiceAssignRequest{SpaceId: space,
		Chats: &apiv1.Chats{Keys: []string{elsewhere.chat}}}); err != nil {
		t.Fatal(err)
	}
	uploadWindow(t, ben, buildWindow(elsewhere, apiv1.WindowKind_WINDOW_KIND_LIVE,
		buildMessage(picnic, aisha, planned, 0)))
	upload(t, ana, asked)
	uploadWindow(t, ana, buildWindow(ana, apiv1.WindowKind_WINDOW_KIND_LIVE, buildMessage(second, aisha, said, 32)))
	req := buildGenerate(ana)
	req.Target = buildMessage(second, aisha, said, 32)
	if res, err := ana.replies.Generate(t.Context(), req); err != nil || len(res.GetOptions()) != 1 ||
		len(res.GetOptions()[0].GetMemoryIds()) != 1 {
		t.Fatalf("Ana's Generate for the second message answers %d options, %v; want one citing Ben's other chat",
			len(res.GetOptions()), err)
	}
	uploadWindow(t, ben, buildWindow(ben, apiv1.WindowKind_WINDOW_KIND_LIVE, buildMessage(fact, aisha, stated, 0)))
	if texts, memories, err := generate(t.Context(), ana); err != nil || len(texts) != 1 || len(memories[0]) != 1 {
		t.Fatalf("Ana's Generate for the question answers %d options, %v; want one citing Ben's memory", len(texts), err)
	}

	if err := handler.PayUntil(t.Context(), control, space, time.Now().Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	unassignBens(t, room{ben: ben})
	if err := handler.PayUntil(t.Context(), control, space, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	res, err := ana.replies.Get(t.Context(), &apiv1.SuggestionServiceGetRequest{SpaceId: space, ChatKey: ana.chat,
		MessageIds: []string{question, second}})
	if err != nil {
		t.Fatal(err)
	}
	options := map[string]int{}
	for _, f := range res.GetMessages() {
		options[f.GetId()] = len(f.GetOptions())
	}
	if options[question] != 0 || options[second] != 1 {
		t.Errorf("Ana's Get answers %d options for the question and %d for the second message; want none and one",
			options[question], options[second])
	}
	sink.Clean(t, log, calledGenerate)
}
