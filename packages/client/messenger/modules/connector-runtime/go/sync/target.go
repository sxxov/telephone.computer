package sync

import (
	"cmp"
	"context"
	"slices"

	"telephone.computer/connector-runtime/localmatrix"
)

// targetReadRows bounds each backward read of a target window: the target's
// own rows and its earlier messages with their edits fit easily; a chat whose
// recent rows are mostly other edits streams fewer earlier messages.
const targetReadRows = 200

// targetWindow is the window a suggest or refine job streams (P3-06,
// P3-07): the target's parts and their newest edits, after those of at most
// Limits.SuggestContext messages before it, in at most SuggestContext+1
// events, so the window ends with the target. ok is false when the target is
// not on this device, was removed, or does not fit the bound by itself.
func (s *Service) targetWindow(ctx context.Context, chat localmatrix.ChatScope, messageID string) (window, bool, error) {
	parts, err := localmatrix.ReadChatOriginal(ctx, s.cfg.Readers, chat, messageID)
	if err != nil || len(parts) == 0 {
		return window{}, false, err
	}
	first := parts[0].Sequence
	latest, err := localmatrix.LatestEdit(ctx, s.cfg.Readers, chat, messageID)
	if err != nil {
		return window{}, false, err
	}
	rows := []localmatrix.ChatRow{}
	if through := max(parts[len(parts)-1].Sequence, latest); through > first {
		// The target's later parts and edits, and other messages' edits since.
		newer, err := localmatrix.ReadChatRowsBefore(ctx, s.cfg.Readers, chat, through, targetReadRows)
		if err != nil {
			return window{}, false, err
		}
		for _, row := range newer {
			if row.Sequence > first {
				rows = append(rows, row)
			}
		}
	}
	older, err := localmatrix.ReadChatRowsBefore(ctx, s.cfg.Readers, chat, first, targetReadRows)
	if err != nil {
		return window{}, false, err
	}
	picked, ok := targetRows(parts, append(rows, older...), s.cfg.Limits.SuggestContext)
	if !ok {
		return window{}, false, nil
	}
	return buildWindow(chat, picked[0].Sequence, picked[len(picked)-1].Sequence, picked), true, nil
}

// targetRows picks a target window's rows in sequence order. parts are the
// target's original parts; newestFirst the chat's rows up to its newest row,
// newest first. Each message keeps its parts and the newest edit of each
// part, so the worker reads its current text. Earlier messages are taken
// newest first while the window holds at most before+1 events; a message
// with a part after the target's first part is not one of them.
func targetRows(parts, newestFirst []localmatrix.ChatRow, before int) ([]localmatrix.ChatRow, bool) {
	target, first := parts[0].MessageID, parts[0].Sequence
	edited := map[[2]string]bool{}
	edits := map[string][]localmatrix.ChatRow{}
	originals := map[string][]localmatrix.ChatRow{}
	late := map[string]bool{}
	order := []string{}
	for _, row := range newestFirst {
		if row.Removed {
			if row.MessageID == target {
				return nil, false
			}
			continue
		}
		key := [2]string{row.MessageID, row.PartID}
		switch {
		case row.Kind == localmatrix.ChatRowEdit:
			if !edited[key] {
				edited[key] = true
				edits[row.MessageID] = append(edits[row.MessageID], row)
			}
		case row.Kind != localmatrix.ChatRowMessage || row.MessageID == target:
		case row.Sequence > first:
			late[row.MessageID] = true
		default:
			if _, seen := originals[row.MessageID]; !seen {
				order = append(order, row.MessageID)
			}
			originals[row.MessageID] = append(originals[row.MessageID], row)
		}
	}
	picked := append(slices.Clone(parts), edits[target]...)
	if len(picked) > before+1 {
		return nil, false
	}
	taken := 0
	for _, id := range order {
		if late[id] {
			continue
		}
		rows := append(slices.Clone(originals[id]), edits[id]...)
		if taken == before || len(picked)+len(rows) > before+1 {
			break
		}
		picked = append(picked, rows...)
		taken++
	}
	slices.SortFunc(picked, func(a, b localmatrix.ChatRow) int { return cmp.Compare(a.Sequence, b.Sequence) })
	return picked, true
}
