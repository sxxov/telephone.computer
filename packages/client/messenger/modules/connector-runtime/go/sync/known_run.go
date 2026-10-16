package sync

import (
	"context"

	"telephone.computer/connector-runtime/localmatrix"
)

// A history run's windows less the messages the owner's tenant already
// holds (M3b), decided once, before the run is first started.

// pendingWindow is a planned history window and its rows as read now.
type pendingWindow struct {
	planned descriptor
	rows    []localmatrix.ChatRow
}

// runPruner checks a run's windows about one status request's worth of
// messages at a time, so only that many windows' rows are held at once.
type runPruner struct {
	service *Service
	state   chatState
	pending []pendingWindow
	sources int
	// The run as checked so far: its windows, the message rows it left out,
	// and the windows it dropped for having no message left.
	windows   []descriptor
	committed int64
	dropped   int
}

func (p *runPruner) add(ctx context.Context, planned descriptor, rows []localmatrix.ChatRow) (outcome, bool) {
	sources := len(currentSources(rows))
	if len(p.pending) > 0 && p.sources+sources > p.service.cfg.Limits.SourceStatusMessages {
		if result, ok := p.flush(ctx); !ok {
			return result, false
		}
	}
	p.pending = append(p.pending, pendingWindow{planned: planned, rows: rows})
	p.sources += sources
	return outcome{}, true
}

// flush asks about the pending windows' messages and keeps each window as
// planned when the tenant holds none of them, rebuilt without the ones it
// holds, or not at all when no message is left.
func (p *runPruner) flush(ctx context.Context) (outcome, bool) {
	keys := make([]sourceKey, 0, p.sources)
	for _, pending := range p.pending {
		keys = append(keys, currentSources(pending.rows)...)
	}
	held, refused, err := p.service.heldSources(ctx, p.state.Key, keys)
	if err != nil {
		return p.service.failure(err, "source_status"), false
	}
	if refused != nil {
		return p.service.enqueueAnswer(*refused), false
	}
	for _, pending := range p.pending {
		kept, dropped := withoutKnown(pending.rows, held)
		p.committed += dropped
		switch {
		case dropped == 0:
			p.windows = append(p.windows, pending.planned)
		case hasMessage(kept):
			rebuilt := buildWindow(p.state.Scope, pending.planned.FromSeq, pending.planned.ThroughSeq, kept)
			p.windows = append(p.windows, rebuilt.descriptor())
		default:
			p.dropped++
		}
	}
	p.pending, p.sources = nil, 0
	return outcome{}, true
}

// pruneRun leaves out of a history run's windows the messages the owner's
// tenant already holds: a window left without messages is dropped, and the
// run counts the left-out messages processed. The payload records the
// result before the run starts, so the run's windows never change after. It
// is not ok when the item ends here: another device uploaded every message,
// or the check failed.
func (s *Service) pruneRun(ctx context.Context, current *item, state chatState, payload *historyPayload) (outcome, bool) {
	pruner := &runPruner{service: s, state: state}
	for _, planned := range payload.Windows {
		rows, err := s.windowRows(ctx, state.Scope, planned.FromSeq, planned.ThroughSeq)
		if err != nil {
			return s.failure(err, "local_read"), false
		}
		if result, ok := pruner.add(ctx, planned, rows); !ok {
			return result, false
		}
	}
	if result, ok := pruner.flush(ctx); !ok {
		return result, false
	}
	if pruner.committed > 0 {
		s.log("sync.sources_known", Fields{"chatKey": state.Key, "kind": string(kindHistory),
			"count": pruner.committed, "windows": pruner.dropped})
	}
	payload.Windows, payload.Committed, payload.Checked = pruner.windows, pruner.committed, true
	if err := s.queue.save(ctx, current.ID, *payload); err != nil {
		return s.failure(err, "queue_write"), false
	}
	if len(pruner.windows) == 0 {
		// The run is over before it starts; its coverage counts them processed.
		return done(), false
	}
	return outcome{}, true
}
