package chats

import (
	"context"
	"maps"
	"slices"
	"strings"

	"telephone.computer/server/ingest"
	tenantdb "telephone.computer/server/store/tenant/gen"
)

// What a window's run keeps of what it carries and of what the model made, read in its lane through the tenant file:
// the messages neither processed at a revision as late nor deleted, the memories an edit's old text made, and the new
// memories that cite no message deleted meanwhile.

// readFresh returns the window's messages, in order, that are not deleted and were processed at no revision as late as
// theirs: a message at an earlier revision than one processed, from a device that has not seen the edit, is left out.
// A Remember's message is kept however it was processed at its own revision, unless it is deleted or was processed at
// a later one: its old text, which an edit invalidated, makes no memory again (C10). read is the window's context
// bundle without its deleted messages, which a device that has not seen the delete still carries: nothing is extracted
// from them, but the model reads them, so they go too (RFC §7.3).
func readFresh(ctx context.Context, q *tenantdb.Queries, w ingest.Window) (fresh, read []ingest.Message,
	err error,
) {
	ids := make([]string, len(w.Messages))
	for i, m := range w.Messages {
		ids[i] = m.ID
	}
	done, err := q.ListProcessed(ctx, tenantdb.ListProcessedParams{ChatKey: w.ChatKey, Ids: ids})
	if err != nil {
		return nil, nil, err
	}
	for _, m := range w.Context {
		ids = append(ids, m.ID)
	}
	deleted, err := q.ListDeleted(ctx, tenantdb.ListDeletedParams{ChatKey: w.ChatKey, Ids: ids})
	if err != nil {
		return nil, nil, err
	}
	for _, m := range w.Messages {
		// a revision processed as late as m's, or for a Remember's message, one later than its own
		stale := func(p tenantdb.ListProcessedRow) bool {
			if m.ID == w.Remember {
				return p.MessageID == m.ID && isEarlier(m.Revision, p.Revision)
			}
			return p.MessageID == m.ID && !isEarlier(p.Revision, m.Revision)
		}
		if !slices.Contains(deleted, m.ID) && !slices.ContainsFunc(done, stale) {
			fresh = append(fresh, m)
		}
	}
	for _, m := range w.Context {
		if !slices.Contains(deleted, m.ID) {
			read = append(read, m)
		}
	}
	return fresh, read, nil
}

// listFreshSuperseded returns the ids of the chat's memories citing a message of fresh at an earlier revision than
// fresh holds it at: an edit's old text.
func listFreshSuperseded(ctx context.Context, q *tenantdb.Queries, chat string, fresh []ingest.Message) ([]string, error) {
	revisions := map[string]string{}
	for _, m := range fresh {
		if m.Revision != "" {
			revisions[m.ID] = m.Revision
		}
	}
	if len(revisions) == 0 {
		return nil, nil
	}
	cited, err := q.ListCiting(ctx, tenantdb.ListCitingParams{ChatKey: chat, Ids: slices.Collect(maps.Keys(revisions))})
	if err != nil {
		return nil, err
	}
	var stale []string
	for _, c := range cited {
		if isEarlier(c.Revision, revisions[c.MessageID]) && !slices.Contains(stale, c.MemoryID) {
			stale = append(stale, c.MemoryID)
		}
	}
	return stale, nil
}

// isEarlier reports whether revision a of a message is earlier than b. A revision is the time of the message's last
// edit in milliseconds, in decimal, or "" as first sent, which is earliest; so a shorter number is earlier, once any
// leading zeros go, and one as long compares as text.
func isEarlier(a, b string) bool {
	a, b = strings.TrimLeft(a, "0"), strings.TrimLeft(b, "0")
	if len(a) != len(b) {
		return len(a) < len(b)
	}
	return a < b
}

// checkFreshRemembered reads the receipt of the Remember keyed key through q, with the memories it made, and says
// whether they answer it: it ran, and made none, or not every one it made is deleted. Once each is (Undo), it runs
// again.
func checkFreshRemembered(ctx context.Context, q *tenantdb.Queries, key string) (o outcome, made []string, found bool,
	err error,
) {
	if o, found, err = readReceipt(ctx, q, key); err != nil || !found {
		return o, nil, false, err
	}
	if made, err = q.ListWindowMemories(ctx, key); err != nil {
		return o, nil, false, err
	}
	return o, made, o.summary.Memories == 0 || len(made) > 0, nil
}

// filterFreshUndeleted returns the memories of made, in order, that cite no message of the chat that is deleted and
// supersede no prior memory a delete took meanwhile: the model wrote such a one having read the prior, which may quote
// what was deleted. Every prior the model is shown exists as the run reads it (llm refuses a supersession of any
// other), so one gone at the commit was deleted since.
func filterFreshUndeleted(ctx context.Context, q *tenantdb.Queries, chat string, made []ingest.Memory) ([]ingest.Memory, error) {
	var cited, priors []string
	for _, m := range made {
		for _, source := range m.Sources {
			cited = append(cited, source.Message)
		}
		priors = append(priors, m.Supersedes...)
	}
	var deleted, extant []string
	var err error
	if len(cited) > 0 {
		if deleted, err = q.ListDeleted(ctx, tenantdb.ListDeletedParams{ChatKey: chat, Ids: cited}); err != nil {
			return nil, err
		}
	}
	if len(priors) > 0 {
		if extant, err = q.ListExtant(ctx, priors); err != nil {
			return nil, err
		}
	}
	var kept []ingest.Memory
	for _, m := range made {
		if !slices.ContainsFunc(m.Sources, func(s ingest.Source) bool { return slices.Contains(deleted, s.Message) }) &&
			!slices.ContainsFunc(m.Supersedes, func(id string) bool { return !slices.Contains(extant, id) }) {
			kept = append(kept, m)
		}
	}
	return kept, nil
}
