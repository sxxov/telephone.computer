package chat

import (
	"context"
	"errors"
	"time"
	"unicode/utf8"

	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
)

// errReplyNotHeld is a reply to a row the chat's network does not hold: a send it has not accepted yet, which it has
// no id of, a message deleted for everyone, or a row of another chat.
var errReplyNotHeld = errors.New("send: the message replied to is not one the chat's network holds")

// Send writes the user's text as a pending row of the chat its key names, which the outbox sends to its network
// (bridge's SendViaOutbox), replying to the row reply_to_key names, if any, and answers the row's key. A key that
// names no chat fails with store.ErrNoChat, and a reply to a row the network does not hold with errReplyNotHeld. A chat
// the account may not post in is refused before anything else, and so is a text longer than the chat's room features
// allow, with nothing written.
func (s *Service) Send(ctx context.Context, req *corev1.SendRequest) (*corev1.SendResponse, error) {
	target, err := s.findSendTarget(ctx, req.GetChatKey(), req.GetReplyToKey())
	if err != nil {
		return nil, err
	}
	if !target.mayPost {
		return &corev1.SendResponse{Outcome: &corev1.SendResponse_Refused_{
			Refused: &corev1.SendResponse_Refused{Reason: corev1.SendRefusal_SEND_REFUSAL_CHAT_READ_ONLY}}}, nil
	}
	if limit := target.features.MaxTextLength; limit > 0 && utf8.RuneCountInString(req.GetText()) > limit {
		return &corev1.SendResponse{Outcome: &corev1.SendResponse_Refused_{
			Refused: &corev1.SendResponse_Refused{Reason: corev1.SendRefusal_SEND_REFUSAL_TOO_LONG}}}, nil
	}
	rowid, _, err := s.sendViaOutbox(ctx, target, bridge.OutboxText{Body: req.GetText(), ReplyTo: target.replyTo,
		At: time.Now()})
	if err != nil {
		return nil, err
	}
	return &corev1.SendResponse{Outcome: &corev1.SendResponse_Queued_{Queued: &corev1.SendResponse_Queued{
		Key: store.FormatTimelineKey(rowid)}}}, nil
}

// sendTarget is where a send goes: the network's Matrix side, its chat's id, what the chat's source says it allows,
// whether the account may post there, and the part it replies to, or the zero OutboxPart.
type sendTarget struct {
	matrix   *bridge.Connector
	chat     int64
	features *event.RoomFeatures
	mayPost  bool
	replyTo  bridge.OutboxPart
}

// findSendTarget returns where a send to the chat chatKey names goes, replying to the row replyToKey names, or to none
// for "".
func (s *Service) findSendTarget(ctx context.Context, chatKey, replyToKey string) (sendTarget, error) {
	st, err := s.loadStore()
	if err != nil {
		return sendTarget{}, err
	}
	target := sendTarget{}
	if target.chat, err = st.FindChatID(ctx, chatKey); err != nil {
		return sendTarget{}, err
	}
	if target.features, err = st.ReadChatFeatures(ctx, target.chat); err != nil {
		return sendTarget{}, err
	}
	rights, err := st.ReadChatPostingRights(ctx, target.chat)
	if err != nil {
		return sendTarget{}, err
	}
	target.mayPost = rights.CanPost()
	if replyToKey != "" {
		part, err := st.ReadMessagePart(ctx, replyToKey)
		if err != nil {
			return sendTarget{}, err
		}
		if !part.IsHeld() || part.Chat != target.chat {
			return sendTarget{}, errReplyNotHeld
		}
		target.replyTo = bridge.BuildOutboxPart(part)
	}
	if target.matrix, err = s.loadMatrix(); err != nil {
		return sendTarget{}, err
	}
	return target, nil
}

// sendViaOutbox sends text through the target's outbox and returns the rowid of the row it wrote, and whether bridgev2
// took the send. A row written is the send, pending, as the timeline draws it: when bridgev2 did not take its event at
// once the row stays pending, so the send is answered as queued, and the log says so; the error is not logged, since
// it can quote the text.
func (s *Service) sendViaOutbox(ctx context.Context, target sendTarget, text bridge.OutboxText) (rowid int64,
	taken bool, err error,
) {
	rowid, err = target.matrix.SendViaOutbox(ctx, target.chat, text)
	if rowid == 0 {
		return 0, false, err
	}
	if err != nil {
		s.log.ErrorContext(ctx, "a send's row was written but bridgev2 did not take it")
	}
	return rowid, err == nil, nil
}
