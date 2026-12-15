// Package search is Space search (RFC §7.5, §7.6): it asks authz once which chats a Space shares with the actor
// (authz.ListSharedChats, the decision the suggestion cache makes too), opens the tenant file of each member granted
// one, with a deadline, and reads only the chats granted: the target chat's recent memories, the memories about the
// same people, and the BM25 candidates of the model's query, which server/ingest's MatchMemories finds, since only
// the content path may open them. It reranks the candidates exactly by the query's embedding and reports its coverage
// (NF-11). It never opens content: the words stay a sensitive.Text, and every error is wrapped in sensitive.WrapErr
// where it enters.
package search

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"sync"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/authz"
	"telephone.computer/server/ingest"
	"telephone.computer/server/store"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/server/vector"
	"telephone.computer/shared/database"
	"telephone.computer/shared/sensitive"
	rebuilddb "telephone.computer/shared/tokenizer/rebuild/gen"
)

// How many candidates each member's file supplies of each kind (RFC §7.5), before the exact rerank.
const (
	matchMax  = 50
	recentMax = 20
	peopleMax = 20
)

// FileDeadline bounds each member's file in one search (RFC §8.4): a slow file is left out, so an answer of many
// searches over a file that misses every deadline still keeps most of its own deadline for its model calls.
const FileDeadline = 2 * time.Second

// Query is what a Space search looks for, as Actor asks it in Space.
type Query struct {
	Actor, Space string
	// Target is the message to answer; the recent memories of every granted copy of its chat are candidates.
	Target suggest.Target
	// Words are the model's query (RFC §7.5, "Space memories"), whose words the BM25 candidates match.
	Words sensitive.Text
	// People are the sender refs of the people in the target's context; the memories they stated, or that are about
	// them, are candidates.
	People []string
	// Vector is the query's embedding, which server/ingest makes, by which the candidates are reranked exactly.
	Vector []float32
	// Limit is how many hits the search returns, best first.
	Limit int
}

// Hit is a memory a search found: its chat, its id, its content, when its first cited message was sent, and its cosine
// similarity to the query's vector.
type Hit struct {
	suggest.Chat
	Memory      string
	Content     sensitive.Text
	SourceStart time.Time
	Score       float64
}

// Found is a Space search's hits, best first, the epochs it read, and its coverage: how many members' files it asked,
// and how many answered by the deadline.
type Found struct {
	Hits            []Hit
	Epochs          suggest.Epochs
	Asked, Answered int
}

type Searcher struct {
	control  *database.File
	tenants  *store.Tenants
	deadline time.Duration
}

func NewSearcher(control *database.File, tenants *store.Tenants, deadline time.Duration) *Searcher {
	return &Searcher{control: control, tenants: tenants, deadline: deadline}
}

// Search finds the memories of q's Space that answer q. It asks authz once which chats the Space shares with q's actor
// and opens the file of each owner granted one, reading only the chats granted; a chat refused is never read.
// When no chat is granted it returns the refusal, a *connect.Error. A file that fails or misses the deadline is not
// counted as answered, and the search goes on without it.
func (s *Searcher) Search(ctx context.Context, q Query) (Found, error) {
	granted, copies, epochs, err := s.grantChats(ctx, q)
	if err != nil {
		return Found{}, err
	}
	owners := make([]string, 0, len(granted))
	for owner := range granted {
		owners = append(owners, owner)
	}
	slices.Sort(owners)
	found := make([][]Hit, len(owners))
	answered := make([]bool, len(owners))
	var wg sync.WaitGroup
	for i, owner := range owners {
		wg.Add(1)
		go func() {
			defer wg.Done()
			hits, err := s.readOwnerHits(ctx, owner, granted[owner], copies[owner], q)
			found[i], answered[i] = hits, err == nil
		}()
	}
	wg.Wait()
	r := Found{Epochs: epochs, Asked: len(owners)}
	for i := range owners {
		if answered[i] {
			r.Answered++
			r.Hits = append(r.Hits, found[i]...)
		}
	}
	slices.SortFunc(r.Hits, func(a, b Hit) int { return cmp.Or(cmp.Compare(b.Score, a.Score), cmp.Compare(a.Memory, b.Memory)) })
	r.Hits = r.Hits[:min(len(r.Hits), q.Limit)]
	return r, nil
}

// grantChats returns the chats granted, by owner, and of them the copies of the target's chat, with the epochs read in
// the transaction that granted them, so a cache write of options made from the hits is conditional on what the grant
// saw.
func (s *Searcher) grantChats(ctx context.Context, q Query) (granted, copies map[string][]string,
	epochs suggest.Epochs, err error,
) {
	copies = map[string][]string{}
	err = s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		if granted, err = authz.ListSharedChats(ctx, tx, q.Actor, q.Space); err != nil {
			return sensitive.WrapErr(err)
		}
		if len(granted) == 0 {
			return sensitive.WrapErr(connect.NewError(connect.CodePermissionDenied, authz.ErrNotShared))
		}
		all, err := suggest.ListCopies(ctx, tx, q.Target.Canonical)
		if err != nil {
			return sensitive.WrapErr(err)
		}
		for _, c := range all {
			if slices.Contains(granted[c.Owner], c.Key) {
				copies[c.Owner] = append(copies[c.Owner], c.Key)
			}
		}
		epochs, err = suggest.ReadEpochs(ctx, tx, q.Target, granted)
		return sensitive.WrapErr(err)
	})
	return granted, copies, epochs, err
}

type candidate struct {
	id, chat string
	content  sensitive.Text
	sent     int64
	vector   []byte
}

// readOwnerHits reads only chats, those granted in owner's file, of which copies are the target chat's.
func (s *Searcher) readOwnerHits(ctx context.Context, owner string, chats, copies []string, q Query) (hits []Hit,
	err error,
) {
	ctx, cancel := context.WithTimeout(ctx, s.deadline)
	defer cancel()
	f, release, err := s.tenants.Open(ctx, owner)
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	defer func() { err = errors.Join(err, sensitive.WrapErr(release())) }()
	inChats, err := json.Marshal(chats)
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	people, err := json.Marshal(q.People)
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	found := map[string]candidate{}
	err = f.Read(ctx, func(tx *sql.Tx) error {
		db := tenantdb.New(tx)
		state, err := rebuilddb.New(tx).SearchRebuildProgress(ctx)
		if err != nil {
			return sensitive.WrapErr(err)
		}
		rows, err := ingest.MatchMemories(ctx, db, q.Words, string(inChats), matchMax,
			state.Source, state.Target, state.Cursor, state.HighWater)
		if err != nil {
			return err
		}
		for _, row := range rows {
			found[row.ID] = candidate{row.ID, row.ChatKey, row.Content, row.SourceStart, row.Vector}
		}
		for _, chat := range copies {
			rows, err := db.ListRecentMemories(ctx, tenantdb.ListRecentMemoriesParams{ChatKey: chat, Limit: recentMax})
			if err != nil {
				return sensitive.WrapErr(err)
			}
			for _, row := range rows {
				found[row.ID] = candidate{row.ID, row.ChatKey, row.Content, row.SourceStart, row.Vector}
			}
		}
		if len(q.People) > 0 {
			rows, err := db.ListPeopleMemories(ctx, tenantdb.ListPeopleMemoriesParams{Chats: string(inChats),
				People: string(people), Limit: peopleMax})
			if err != nil {
				return sensitive.WrapErr(err)
			}
			for _, row := range rows {
				found[row.ID] = candidate{row.ID, row.ChatKey, row.Content, row.SourceStart, row.Vector}
			}
		}
		return nil
	})
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	for _, c := range found {
		hits = append(hits, Hit{Chat: suggest.Chat{Owner: owner, Key: c.chat}, Memory: c.id, Content: c.content,
			SourceStart: time.UnixMilli(c.sent), Score: vector.MeasureCosine(q.Vector, vector.Decode(c.vector))})
	}
	return hits, nil
}
