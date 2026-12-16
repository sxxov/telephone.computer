package reply

import (
	"context"
	"database/sql"
	"errors"
	"maps"
	"slices"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/bundle"
	"telephone.computer/server/ingest"
	"telephone.computer/server/search"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/sensitive"
)

// answerTimeout bounds one answer, its model calls, its searches and its end, whatever the call's own deadline: RFC
// §7.3's interactive deadline, which a phone's call waits out at most. An answer that reaches it answers nothing.
const answerTimeout = 60 * time.Second

// answerHitsMax is how many memories one search returns, best first: ingest shows the model as many of them as fit
// its byte bound, and only those become the answer's dependencies.
const answerHitsMax = 20

// answerStart is what an answer's one control read decides: the cache key, the asker's copy of the target's chat, the
// rev and that chat's epoch, and the copies of the target's chat, which tell a memory of this chat from another's.
type answerStart struct {
	key    suggest.Key
	chat   suggest.Chat
	epochs suggest.Epochs
	copies []suggest.Chat
}

// readAnswerStart is an answer's start for user, read through tx: authz's paid decision over the asker's copy of the
// target's chat, never ReadMemories alone, which may open to a Space not paid for; the target's flag, its rev and that
// chat's epoch; and the copies of the target's chat. It refuses a chat the Space does not share with user as
// PermissionDenied, and a target no member's window flagged as FailedPrecondition, before any model call.
func (s *Service) readAnswerStart(ctx context.Context, tx *sql.Tx, user, space, chat, target string) (
	start answerStart, err error,
) {
	start.chat = suggest.Chat{Owner: user, Key: chat}
	shared, err := authz.CheckSharedChats(ctx, tx, user, space, map[string][]string{user: {chat}})
	if err != nil {
		return start, err
	}
	if !shared {
		return start, connect.NewError(connect.CodePermissionDenied, authz.ErrNotShared)
	}
	canonical, registered, err := suggest.ReadCanonical(ctx, tx, start.chat)
	if err != nil {
		return start, err
	}
	if !registered {
		return start, connect.NewError(connect.CodeFailedPrecondition, suggest.ErrNotFlagged)
	}
	start.key = s.readKey(space, suggest.Target{Canonical: canonical, Message: target})
	start.epochs, err = suggest.ReadEpochs(ctx, tx, start.key.Target, map[string][]string{user: {chat}})
	if errors.Is(err, suggest.ErrNotFlagged) {
		return start, connect.NewError(connect.CodeFailedPrecondition, suggest.ErrNotFlagged)
	}
	if err != nil {
		return start, err
	}
	start.copies, err = suggest.ListCopies(ctx, tx, canonical)
	return start, err
}

// refuseEndedAnswer is the refusal of a call whose context ended while it waited on its answer: the caller's deadline or
// cancel, by its code, so the call log records it as refused rather than as a failure of the server.
func refuseEndedAnswer(ctx context.Context) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return connect.NewError(connect.CodeDeadlineExceeded, context.DeadlineExceeded)
	}
	return connect.NewError(connect.CodeCanceled, context.Canceled)
}

// buildAnswerTarget is the target message with its bundle as ingest reads it, for user: the replies that quote it
// apart from the messages before it and the ones it quotes.
func buildAnswerTarget(user string, message apiv1server.WindowMessage, context []apiv1server.WindowMessage,
	participants []apiv1server.Participant, self []string,
) ingest.Target {
	t := ingest.Target{Tenant: user, Key: uuid.NewString(), Message: bundle.ConvertMessage(message),
		Names: bundle.MapNames(participants), Self: self}
	for _, m := range bundle.ConvertMessages(context) {
		if m.ReplyTo == t.Message.ID {
			t.Replies = append(t.Replies, m)
		} else {
			t.Context = append(t.Context, m)
		}
	}
	return t
}

// writeAnswer writes target's options for user from start, as ask asks when it is not blank: ingest.WriteOptions over
// one Space search a search. It returns the entry the answer's end checks: the start's key, chat and rev, the epoch
// each chat had when it was first read, every memory the answer showed, and its options.
func (s *Service) writeAnswer(ctx context.Context, user string, start answerStart, target ingest.Target,
	ask sensitive.Text,
) (suggest.Entry, error) {
	searched := &answerSearch{searcher: s.searcher, copies: start.copies, epochs: maps.Clone(start.epochs.Chats),
		query: search.Query{Actor: user, Space: start.key.Space, Target: start.key.Target,
			People: listAnswerPeople(start.chat.Key, target), Limit: answerHitsMax}}
	written, err := ingest.WriteOptions(ctx, s.models, target, searched.findEvidence, ask)
	if err != nil {
		return suggest.Entry{}, err
	}
	entry := suggest.Entry{Key: start.key, TargetChat: start.chat,
		Epochs: suggest.Epochs{Target: start.epochs.Target, Chats: searched.epochs}}
	for _, m := range written.Shown {
		entry.Dependencies = append(entry.Dependencies, convertShownMemory(m))
	}
	for _, o := range written.Options {
		option := suggest.Option{Text: o.Text}
		for _, m := range o.Memories {
			option.Memories = append(option.Memories, convertShownMemory(m))
		}
		entry.Options = append(entry.Options, option)
	}
	return entry, nil
}

// convertShownMemory is a memory an answer showed, as the cache names it.
func convertShownMemory(m ingest.MemoryKey) suggest.Dependency {
	return suggest.Dependency{Chat: suggest.Chat{Owner: m.Owner, Key: m.Chat}, Memory: m.Memory}
}

// listAnswerPeople is the sender refs, in chat, of the people in t and its bundle, each once: Space search's
// candidates include the memories they stated or are about.
func listAnswerPeople(chat string, t ingest.Target) []string {
	var people []string
	for _, m := range slices.Concat([]ingest.Message{t.Message}, t.Context, t.Replies) {
		if ref := ingest.FormatSenderRef(chat, m.Sender); !slices.Contains(people, ref) {
			people = append(people, ref)
		}
	}
	return people
}

// answerSearch is an answer's SearchFn over Space search: each search is one Searcher.Search, which decides its grant
// and reads its epochs in its own control read. It keeps, for each chat, the epoch read when it was first granted, by
// the start or the first search that granted it, never a later one, so a change between two searches fails the
// answer's end.
type answerSearch struct {
	searcher *search.Searcher
	query    search.Query
	copies   []suggest.Chat
	epochs   map[suggest.Chat]int64
}

// findEvidence runs one search for the model's query, whose embedding is vector, and returns its hits as the model's
// evidence, each a memory of a copy of the target's chat or of another chat.
func (a *answerSearch) findEvidence(ctx context.Context, query sensitive.Text, vector []float32) (
	[]ingest.Evidence, error,
) {
	q := a.query
	q.Words, q.Vector = query, vector
	found, err := a.searcher.Search(ctx, q)
	if err != nil {
		return nil, err
	}
	for c, epoch := range found.Epochs.Chats {
		if _, read := a.epochs[c]; !read {
			a.epochs[c] = epoch
		}
	}
	evidence := make([]ingest.Evidence, len(found.Hits))
	for i, h := range found.Hits {
		evidence[i] = ingest.Evidence{MemoryKey: ingest.MemoryKey{Owner: h.Owner, Chat: h.Key, Memory: h.Memory},
			Content: h.Content, SourceStart: h.SourceStart, SameChat: slices.Contains(a.copies, h.Chat)}
	}
	return evidence, nil
}
