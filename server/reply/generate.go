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
	"telephone.computer/server/identity/session"
	"telephone.computer/server/ingest"
	"telephone.computer/server/search"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// generateTimeout bounds one answer, its model calls, its searches and its write, whatever the call's own deadline:
// RFC §7.3's interactive deadline, which a phone's call waits out at most. An answer that reaches it keeps nothing.
const generateTimeout = 60 * time.Second

// generateHitsMax is how many memories one search returns, best first: ingest shows the model as many of them as fit
// its byte bound, and only those become the answer's dependencies.
const generateHitsMax = 20

// generateFlightKey names one answer: the Space, the canonical target and the rev its start read, so every member's
// call for one message joins one run, and a change of the target starts another.
type generateFlightKey struct {
	space  string
	target suggest.Target
	rev    int64
}

// generateFlight is one answer in flight, which each call for its key joins until done closes.
type generateFlight struct{ done chan struct{} }

// generateStart is what an answer's one control read decides: the cache key, the asker's copy of the target's chat,
// the rev and that chat's epoch, the copies of the target's chat, which tell a memory of this chat from another's, and
// the options the Space already holds, if found, when the generation began.
type generateStart struct {
	key     suggest.Key
	chat    suggest.Chat
	epochs  suggest.Epochs
	copies  []suggest.Chat
	options []suggest.Option
	found   bool
	at      time.Time
}

// Generate answers the options the Space holds for req's target, making them on a miss (RFC §7.5, "Space memories").
// Its start refuses a chat the Space does not share with the caller as PermissionDenied, and a target no member's
// window flagged as FailedPrecondition, before any model call. A miss joins the answer in flight for the target, or
// starts one, and waits for it; the call then answers what the cache answers the caller, none when a change raced the
// answer or the answer failed. A call that ends first leaves the answer running for the next.
func (s *Service) Generate(ctx context.Context, req apiv1server.GenerateRequest) (apiv1server.GenerateResponse,
	error,
) {
	user := session.ReadCaller(ctx).User
	start, err := s.readGenerateStart(ctx, user, req)
	if err != nil || start.found {
		return apiv1server.GenerateResponse{Options: convertOptions(start.options)}, err
	}
	f := s.joinGenerate(ctx, user, start, req)
	select {
	case <-f.done:
	case <-ctx.Done():
		return apiv1server.GenerateResponse{}, refuseEnded(ctx)
	}
	var options []suggest.Option
	err = s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		options, _, err = suggest.Find(ctx, tx, user, start.key)
		return err
	})
	return apiv1server.GenerateResponse{Options: convertOptions(options)}, err
}

// refuseEnded is the refusal of a call whose context ended while it waited on its answer: the caller's deadline or
// cancel, by its code, so the call log records it as refused rather than as a failure of the server.
func refuseEnded(ctx context.Context) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return connect.NewError(connect.CodeDeadlineExceeded, context.DeadlineExceeded)
	}
	return connect.NewError(connect.CodeCanceled, context.Canceled)
}

// readGenerateStart is an answer's one control read for user: authz's paid decision over the asker's copy of the
// target's chat, never ReadMemories alone, which may open to a Space not paid for; the target's flag, its rev and that
// chat's epoch; the copies of the target's chat; and the options the Space holds for it, if valid.
func (s *Service) readGenerateStart(ctx context.Context, user string, req apiv1server.GenerateRequest) (
	start generateStart, err error,
) {
	start.chat = suggest.Chat{Owner: user, Key: req.ChatKey}
	err = s.control.Read(ctx, func(tx *sql.Tx) error {
		shared, err := authz.CheckSharedChats(ctx, tx, user, req.SpaceId, map[string][]string{user: {req.ChatKey}})
		if err != nil {
			return err
		}
		if !shared {
			return connect.NewError(connect.CodePermissionDenied, authz.ErrNotShared)
		}
		canonical, registered, err := suggest.ReadCanonical(ctx, tx, start.chat)
		if err != nil {
			return err
		}
		if !registered {
			return connect.NewError(connect.CodeFailedPrecondition, suggest.ErrNotFlagged)
		}
		start.key = s.readKey(req.SpaceId, suggest.Target{Canonical: canonical, Message: req.Target.Id})
		start.epochs, err = suggest.ReadEpochs(ctx, tx, start.key.Target, map[string][]string{user: {req.ChatKey}})
		if errors.Is(err, suggest.ErrNotFlagged) {
			return connect.NewError(connect.CodeFailedPrecondition, suggest.ErrNotFlagged)
		}
		if err != nil {
			return err
		}
		if start.copies, err = suggest.ListCopies(ctx, tx, canonical); err != nil {
			return err
		}
		start.options, start.found, err = suggest.Find(ctx, tx, user, start.key)
		return err
	})
	start.at = time.Now()
	return start, err
}

// joinGenerate returns the answer in flight for start's target, or starts one for user's req, detached from ctx.
func (s *Service) joinGenerate(ctx context.Context, user string, start generateStart,
	req apiv1server.GenerateRequest,
) *generateFlight {
	key := generateFlightKey{space: start.key.Space, target: start.key.Target, rev: start.epochs.Target}
	s.mu.Lock()
	defer s.mu.Unlock()
	if f := s.flights[key]; f != nil {
		return f
	}
	f := &generateFlight{done: make(chan struct{})}
	s.flights[key] = f
	go s.runGenerate(context.WithoutCancel(ctx), key, f, user, start, buildGenerateTarget(user, req))
	return f
}

// buildGenerateTarget is req's target with its bundle as ingest reads it, for user: the replies that quote it apart
// from the messages before it and the ones it quotes.
func buildGenerateTarget(user string, req apiv1server.GenerateRequest) ingest.Target {
	t := ingest.Target{Tenant: user, Key: uuid.NewString(), Message: bundle.ConvertMessage(req.Target),
		Names: bundle.MapNames(req.Participants), Self: req.Self}
	for _, m := range bundle.ConvertMessages(req.Context) {
		if m.ReplyTo == t.Message.ID {
			t.Replies = append(t.Replies, m)
		} else {
			t.Context = append(t.Context, m)
		}
	}
	return t
}

// runGenerate makes the options of start's target for user and keeps them, then ends f: the answer, within
// generateTimeout, then its one conditional write. A failed answer keeps nothing, and a refused write logs NotKept.
// It first reads the cache again and ends at once on a hit: a start that missed while another answer for the target
// was writing begins its run only after that answer left the flights, and its newer generation would replace options
// members have already read.
func (s *Service) runGenerate(ctx context.Context, key generateFlightKey, f *generateFlight, user string,
	start generateStart, target ingest.Target,
) {
	defer func() {
		s.mu.Lock()
		delete(s.flights, key)
		s.mu.Unlock()
		close(f.done)
	}()
	ctx, cancel := context.WithTimeout(ctx, generateTimeout)
	defer cancel()
	var found bool
	if err := s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		_, found, err = suggest.Find(ctx, tx, user, start.key)
		return err
	}); err != nil || found {
		if err != nil {
			s.logger.WarnContext(ctx, NotGenerated, logging.Attr.LogErrClass(err))
		}
		return
	}
	searched := &generateSearch{searcher: s.searcher, copies: start.copies, epochs: maps.Clone(start.epochs.Chats),
		query: search.Query{Actor: user, Space: start.key.Space, Target: start.key.Target,
			People: listGeneratePeople(start.chat.Key, target), Limit: generateHitsMax}}
	written, err := ingest.WriteOptions(ctx, s.models, target, searched.findEvidence, sensitive.Text{})
	if err != nil {
		s.logger.WarnContext(ctx, NotGenerated, logging.Attr.LogErrClass(err))
		return
	}
	entry := suggest.Entry{Key: start.key, TargetChat: start.chat, Generation: start.at,
		Epochs: suggest.Epochs{Target: start.epochs.Target, Chats: searched.epochs}}
	for _, m := range written.Shown {
		entry.Dependencies = append(entry.Dependencies, convertGenerateMemory(m))
	}
	for _, o := range written.Options {
		option := suggest.Option{Text: o.Text}
		for _, m := range o.Memories {
			option.Memories = append(option.Memories, convertGenerateMemory(m))
		}
		entry.Options = append(entry.Options, option)
	}
	var wrote bool
	err = s.control.Write(ctx, func(tx *sql.Tx) (err error) {
		wrote, err = suggest.Put(ctx, tx, user, entry, time.Now())
		return err
	})
	switch {
	case err != nil:
		s.logger.WarnContext(ctx, NotGenerated, logging.Attr.LogErrClass(err))
	case !wrote:
		s.logger.InfoContext(ctx, NotKept)
	}
}

// convertGenerateMemory is a memory an answer showed, as the cache names it.
func convertGenerateMemory(m ingest.MemoryKey) suggest.Dependency {
	return suggest.Dependency{Chat: suggest.Chat{Owner: m.Owner, Key: m.Chat}, Memory: m.Memory}
}

// listGeneratePeople is the sender refs, in chat, of the people in t and its bundle, each once: Space search's
// candidates include the memories they stated or are about.
func listGeneratePeople(chat string, t ingest.Target) []string {
	var people []string
	for _, m := range slices.Concat([]ingest.Message{t.Message}, t.Context, t.Replies) {
		if ref := ingest.FormatSenderRef(chat, m.Sender); m.Sender != "" && !slices.Contains(people, ref) {
			people = append(people, ref)
		}
	}
	return people
}

// generateSearch is an answer's SearchFn over Space search: each search is one Searcher.Search, which decides its
// grant and reads its epochs in its own control read. It keeps, for each chat, the epoch read when it was first
// granted, by the start or the first search that granted it, never a later one, so a change between two searches
// refuses the answer's write.
type generateSearch struct {
	searcher *search.Searcher
	query    search.Query
	copies   []suggest.Chat
	epochs   map[suggest.Chat]int64
}

// findEvidence runs one search for the model's query, whose embedding is vector, and returns its hits as the model's
// evidence, each a memory of a copy of the target's chat or of another chat.
func (g *generateSearch) findEvidence(ctx context.Context, query sensitive.Text, vector []float32) (
	[]ingest.Evidence, error,
) {
	q := g.query
	q.Words, q.Vector = query, vector
	found, err := g.searcher.Search(ctx, q)
	if err != nil {
		return nil, err
	}
	for c, epoch := range found.Epochs.Chats {
		if _, read := g.epochs[c]; !read {
			g.epochs[c] = epoch
		}
	}
	evidence := make([]ingest.Evidence, len(found.Hits))
	for i, h := range found.Hits {
		evidence[i] = ingest.Evidence{MemoryKey: ingest.MemoryKey{Owner: h.Owner, Chat: h.Key, Memory: h.Memory},
			Content: h.Content, SourceStart: h.SourceStart, SameChat: slices.Contains(g.copies, h.Chat)}
	}
	return evidence, nil
}
