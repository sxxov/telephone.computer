// Package reply serves SuggestionService (RFC §7.5, §7.6, §7.9): the reply options of a message a member's window
// flagged, which a Space makes once and every member reads (SU-4, C104).
//
// Get reads them from the cache (server/suggest). Generate makes them on a miss, in three steps:
//   - one control read starts the answer: the paid grant of the asker's chat, the target's flag and rev, and the epoch
//     of the asker's chat, so an unshared chat or an unflagged target is refused before any model call;
//   - server/ingest writes the options while the model searches the Space's memories, each search one Space search
//     (server/search) that decides its own grant;
//   - one conditional write keeps them (suggest.Put), over the start's rev, the epoch each chat had when it was first
//     read, and every memory the answer showed.
//
// The answer runs detached from the call, with its own deadline, single-flight on the Space, the canonical target and
// its rev, so a retry or another member's call joins the run in flight. Each caller then answers what the cache answers
// it, so an answer a change raced leaves the server as none.
//
// Ask takes the same three steps with the asker's words set (C104), but its options are the asker's alone: it never
// reads or writes the cache. Its end is one control transaction that runs the write's check (suggest.CheckEntry) over
// what the answer read and showed, and answers no options when it fails. It runs detached too, single-flight on the
// asker, the target and its rev, and a digest of the words, so only the asker's retry of the same words joins it.
//
// Content stays in shared/sensitive types and reaches no log, error or metric, nor do the words' digest or a query: a
// refused write or a failed check logs one constant line, and a failed answer its error's class.
package reply

import (
	"log/slog"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/llm"
	"telephone.computer/server/search"
	"telephone.computer/server/store"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	"telephone.computer/shared/sensitive"
)

// What an answer logs: never an id or a word.
const (
	// NotKept is an answer whose options a change raced, so the cache refused them: logged at Info, so the stand and
	// production show how often a write is refused.
	NotKept = "a generation's options were not kept"
	// NotGenerated is an answer that failed before its end, logged at Warn with the error's class alone.
	NotGenerated = "a generation failed"
	// NotAnswered is an Ask whose check a change raced, so it answered no options: logged at Info, as NotKept is.
	NotAnswered = "an ask's options were not answered"
)

// Service serves SuggestionService: the cache in control.db, the Space's memories through Space search, and the model
// through the gateway.
type Service struct {
	control  *database.File
	searcher *search.Searcher
	models   *llm.Gateway
	logger   *slog.Logger

	// generations are the generations in flight, which every member's call for a target joins.
	generations flights[generateFlightKey, struct{}]
	// asks are the Asks in flight, which only the asker's retry of the same words joins, each answering its options.
	asks flights[askFlightKey, []suggest.Option]
}

// New returns the Service over control and the tenant files, writing options through models and logging to logger.
func New(control *database.File, tenants *store.Tenants, models *llm.Gateway, logger *slog.Logger) *Service {
	return &Service{control: control, searcher: search.NewSearcher(control, tenants, search.FileDeadline), models: models,
		logger: logger}
}

// readKey is the cache key of target in space, for the model and prompt revision that write its options.
func (s *Service) readKey(space string, target suggest.Target) suggest.Key {
	model, prompt := s.models.ReadRevision(llm.GenerateSuggestion)
	return suggest.Key{Space: space, Target: target, Model: model, Prompt: prompt}
}

// convertOptions returns options as the API answers them: each one's text, through the generated response's setter
// (proposal 0020), and the ids of the memories it cites.
func convertOptions(options []suggest.Option) []apiv1server.SuggestionOption {
	out := make([]apiv1server.SuggestionOption, len(options))
	for i, o := range options {
		out[i].Text = sensitive.NewText(o.Text)
		for _, m := range o.Memories {
			out[i].MemoryIds = append(out[i].MemoryIds, m.Memory)
		}
	}
	return out
}
