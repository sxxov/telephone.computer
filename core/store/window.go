package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strconv"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/window"
)

// GroupWindowMessages groups rows in timeline order into messages: each run of rows with one network id, its parts.
func GroupWindowMessages(rows []coredb.Message) [][]coredb.Message {
	var out [][]coredb.Message
	for i, row := range rows {
		if i > 0 && rows[i-1].SourceID == row.SourceID {
			out[len(out)-1] = append(out[len(out)-1], row)
			continue
		}
		out = append(out, []coredb.Message{row})
	}
	return out
}

// BuildWindowMessages composes rows, in timeline order, as a memory window carries them: each message's parts together,
// at the revision of its last edit, its time in milliseconds, or "" as first sent, each part's text shortened to
// apiv1.WindowPart_TextMaxLen. window.ListSources of them keys the window.
func BuildWindowMessages(rows []coredb.Message) []*apiv1.WindowMessage {
	var out []*apiv1.WindowMessage
	for _, message := range GroupWindowMessages(rows) {
		head := message[0]
		var edited int64
		parts := make([]*apiv1.WindowPart, len(message))
		for i, part := range message {
			edited = max(edited, part.EditedTs)
			parts[i] = &apiv1.WindowPart{Id: part.Part, Text: shortenText(part.Text, apiv1.WindowPart_TextMaxLen)}
		}
		m := &apiv1.WindowMessage{Id: head.SourceID.String, SentAt: timestamppb.New(time.UnixMilli(head.SortTs)),
			Sender: head.Sender, ReplyTo: head.ReplyTo, Parts: parts}
		if edited != 0 {
			m.Revision = strconv.FormatInt(edited, 10)
		}
		out = append(out, m)
	}
	return out
}

// BuildWindowUpload composes the upload of a queued window (core/sync) from its rows as they stand now, in one read, or
// returns nil when none is left. A row deleted since, from the device or for everyone, is left out; an edited one
// carries its new text and revision, and the window_key is of what the upload carries. Its context bundle is the
// window.ContextMessages rows before its first and each message it quotes from further back; its participants are the
// senders of both that the device has a name for, and self is the owner's sender ids in the chat. wait_ms is the
// caller's.
func (s *Store) BuildWindowUpload(ctx context.Context, u coredb.ListDueUploadsRow) (*apiv1.UploadWindowRequest, error) {
	var req *apiv1.UploadWindowRequest
	err := s.Read(ctx, func(q *coredb.Queries) error {
		rows, err := readWindowRows(ctx, q, u.ChatID, u.Rowids)
		if err != nil || len(rows) == 0 {
			return err
		}
		bundle, err := readWindowContext(ctx, q, u.ChatID, rows)
		if err != nil {
			return err
		}
		participants, err := listParticipants(ctx, q, u.ChatID, slices.Concat(rows, bundle))
		if err != nil {
			return err
		}
		self, err := q.ListSelfSenders(ctx, u.ChatID)
		if err != nil {
			return err
		}
		messages := BuildWindowMessages(rows)
		sources := window.ListSources(messages, window.ReadUploaded)
		req = &apiv1.UploadWindowRequest{
			WindowKey: window.DeriveKey(u.ChatKey, u.Kind, sources), ChatKey: u.ChatKey, Kind: u.Kind,
			Messages: messages, Context: BuildWindowMessages(bundle), Participants: participants, Self: self,
		}
		return nil
	})
	return req, err
}

// BuildReplyWindow composes the window SuggestionService.Generate makes target's options from, its request for a
// message of the chat keyed chatKey in the Space keyed spaceKey, from its rows as they stand now (readReplyBundle), or
// returns nil when the chat no longer holds target as it was listed.
func (s *Store) BuildReplyWindow(ctx context.Context, chatKey, spaceKey string, target ReplyTarget) (
	*apiv1.GenerateRequest, error,
) {
	var req *apiv1.GenerateRequest
	err := s.Read(ctx, func(q *coredb.Queries) error {
		bundle, err := readReplyBundle(ctx, q, chatKey, target)
		if err != nil || bundle == nil {
			return err
		}
		req = &apiv1.GenerateRequest{SpaceId: spaceKey, ChatKey: chatKey, Target: bundle.target,
			Context: bundle.context, Participants: bundle.participants, Self: bundle.self}
		return nil
	})
	return req, err
}

// BuildAskWindow composes SuggestionService.Ask's request for target, a message of the chat keyed chatKey, in the
// Space keyed spaceKey, with the user's words: the window BuildReplyWindow composes for its generation, and the words.
// It returns nil as BuildReplyWindow does.
func (s *Store) BuildAskWindow(ctx context.Context, chatKey, spaceKey string, target ReplyTarget, words string) (
	*apiv1.AskRequest, error,
) {
	var req *apiv1.AskRequest
	err := s.Read(ctx, func(q *coredb.Queries) error {
		bundle, err := readReplyBundle(ctx, q, chatKey, target)
		if err != nil || bundle == nil {
			return err
		}
		req = &apiv1.AskRequest{SpaceId: spaceKey, ChatKey: chatKey, Target: bundle.target, Context: bundle.context,
			Participants: bundle.participants, Self: bundle.self, Words: words}
		return nil
	})
	return req, err
}

// replyBundle is what a generation or an Ask sends of a message: the message, what it is read with, who wrote them,
// and the user's own sender ids.
type replyBundle struct {
	target       *apiv1.WindowMessage
	context      []*apiv1.WindowMessage
	participants []*apiv1.Participant
	self         []string
}

// readReplyBundle reads, through q, what a generation or an Ask sends of target, a message of the chat keyed chatKey,
// from its rows as they stand now, or nil when the chat no longer holds target as it was listed (HoldsReplyTarget):
// deleted, edited since, or replied to by the user. The target goes at the revision of its last edit. Its context is
// what BuildWindowUpload's bundle is for a window of the target alone, then the replies that quote it, up to
// apiv1.GenerateRequest_ContextMaxItems in all; its participants and self are as BuildWindowUpload's.
func readReplyBundle(ctx context.Context, q *coredb.Queries, chatKey string, target ReplyTarget) (*replyBundle, error) {
	chatID, err := findChatID(ctx, q, chatKey)
	if errors.Is(err, ErrNoChat) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	source := sql.NullString{String: target.ID, Valid: true}
	unchanged, err := q.HoldsReplyTarget(ctx, coredb.HoldsReplyTargetParams{ChatID: chatID, SourceID: source,
		EditedTs: target.EditedTs})
	if err != nil || !unchanged.Valid || !unchanged.Bool {
		return nil, err
	}
	ids, err := json.Marshal([]string{target.ID})
	if err != nil {
		return nil, err
	}
	rows, err := q.ListMessagesByID(ctx, coredb.ListMessagesByIDParams{ChatID: chatID, Ids: string(ids),
		Written: writtenMessageKinds[0], OrWritten: writtenMessageKinds[1]})
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	bundle, err := readWindowContext(ctx, q, chatID, rows)
	if err != nil {
		return nil, err
	}
	// Each row is at most one message, so rows within the bound keep the messages within it.
	last := rows[len(rows)-1]
	replies, err := q.ListMessageReplies(ctx, coredb.ListMessageRepliesParams{ChatID: chatID, SortTs: last.SortTs,
		Seq: last.Seq, ReplyTo: target.ID, Written: writtenMessageKinds[0], OrWritten: writtenMessageKinds[1],
		Limit: int64(max(0, apiv1.GenerateRequest_ContextMaxItems-len(bundle)))})
	if err != nil {
		return nil, err
	}
	bundle = append(bundle, replies...)
	participants, err := listParticipants(ctx, q, chatID, slices.Concat(rows, bundle))
	if err != nil {
		return nil, err
	}
	self, err := q.ListSelfSenders(ctx, chatID)
	if err != nil {
		return nil, err
	}
	return &replyBundle{target: BuildWindowMessages(rows)[0], context: BuildWindowMessages(bundle),
		participants: participants, self: self}, nil
}

// readWindowRows returns the rows of rowids, a JSON array, in its order, without those gone since, and only those of
// the chat chatID: a window carries one chat's messages. It carries only what people wrote (IsWrittenMessage),
// whatever a plan queued, since this is where raw content leaves for the server.
func readWindowRows(ctx context.Context, q *coredb.Queries, chatID int64, rowids string) ([]coredb.Message, error) {
	var order []int64
	if err := json.Unmarshal([]byte(rowids), &order); err != nil {
		return nil, err
	}
	found, err := q.ListMessagesByRowid(ctx, coredb.ListMessagesByRowidParams{Rowids: rowids, ChatID: chatID})
	if err != nil {
		return nil, err
	}
	byRowid := make(map[int64]coredb.Message, len(found))
	for _, row := range found {
		byRowid[row.Rowid] = row
	}
	var rows []coredb.Message
	for _, rowid := range order {
		if row, ok := byRowid[rowid]; ok && !row.Deleted && IsWrittenMessage(row.Kind) {
			rows = append(rows, row)
		}
	}
	return rows, nil
}

// readWindowContext returns the context bundle of a window's rows, in timeline order: the window.ContextMessages rows
// before its first, and each message it quotes that neither holds.
func readWindowContext(ctx context.Context, q *coredb.Queries, chatID int64, rows []coredb.Message) (
	[]coredb.Message, error,
) {
	bundle, err := q.ListMessagesBefore(ctx, coredb.ListMessagesBeforeParams{ChatID: chatID, SortTs: rows[0].SortTs,
		Seq: rows[0].Seq, Limit: window.ContextMessages,
		Written: writtenMessageKinds[0], OrWritten: writtenMessageKinds[1]})
	if err != nil {
		return nil, err
	}
	held := map[string]bool{}
	for _, row := range slices.Concat(rows, bundle) {
		held[row.SourceID.String] = true
	}
	var quoted []string
	for _, row := range rows {
		if row.ReplyTo != "" && !held[row.ReplyTo] {
			held[row.ReplyTo] = true
			quoted = append(quoted, row.ReplyTo)
		}
	}
	if len(quoted) > 0 {
		ids, err := json.Marshal(quoted)
		if err != nil {
			return nil, err
		}
		targets, err := q.ListMessagesByID(ctx, coredb.ListMessagesByIDParams{ChatID: chatID, Ids: string(ids),
			Written: writtenMessageKinds[0], OrWritten: writtenMessageKinds[1]})
		if err != nil {
			return nil, err
		}
		bundle = append(bundle, targets...)
	}
	slices.SortFunc(bundle, CompareTimelineRows)
	return bundle, nil
}

// shortenText returns text cut to its first n characters, as the schema counts them: code points.
func shortenText(text string, n int) string {
	count := 0
	for at := range text {
		if count == n {
			return text[:at]
		}
		count++
	}
	return text
}

// listParticipants names each sender of rows that the device has a name for, by id, the name shortened to
// apiv1.Participant_NameMaxLen.
func listParticipants(ctx context.Context, q *coredb.Queries, chatID int64, rows []coredb.Message,
) ([]*apiv1.Participant, error) {
	var senders []string
	for _, row := range rows {
		if !slices.Contains(senders, row.Sender) {
			senders = append(senders, row.Sender)
		}
	}
	names, err := listSenderNames(ctx, q, chatID, senders)
	if err != nil {
		return nil, err
	}
	var out []*apiv1.Participant
	for _, id := range slices.Sorted(maps.Keys(names)) {
		if name := names[id]; name != "" {
			out = append(out, &apiv1.Participant{Id: id, Name: shortenText(name, apiv1.Participant_NameMaxLen)})
		}
	}
	return out, nil
}
