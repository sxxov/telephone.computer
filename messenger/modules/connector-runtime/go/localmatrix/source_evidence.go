package localmatrix

import (
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	meta "go.mau.fi/mautrix-meta/pkg/connector"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
)

const maxSourceEditTargetBytes = 256

type SourceEditEvidence struct {
	Family string
	Token  string
}

func sourceOriginalMessageAt(remote bridgev2.RemoteEvent, network string, meta *database.Message) *time.Time {
	message, ok := remote.(*wa.WAMessageEvent)
	if network != "whatsapp" || !ok || message == nil || meta == nil || message.MessageInfoWrapper == nil || message.MsgEvent == nil {
		return nil
	}
	raw := message.MsgEvent
	if message.GetType() != bridgev2.RemoteEventMessageUpsert || raw.SourceWebMsg != nil ||
		raw.UnavailableRequestID != "" || raw.IsEdit || raw.Info.Edit != types.EditAttributeEmpty ||
		message.Info.Edit != types.EditAttributeEmpty || raw.NewsletterMeta != nil || raw.Info.Timestamp.IsZero() {
		return nil
	}
	actual := raw.Info.MessageSource
	wrapped := message.Info.MessageSource
	if raw.Info.ID == "" || raw.Info.ID != message.Info.ID ||
		!raw.Info.Timestamp.Equal(message.Info.Timestamp) || !raw.Info.Timestamp.Equal(meta.Timestamp) ||
		actual.Chat != wrapped.Chat || actual.Sender != wrapped.Sender ||
		actual.IsFromMe != wrapped.IsFromMe || actual.IsGroup != wrapped.IsGroup ||
		actual.AddressingMode != wrapped.AddressingMode || actual.SenderAlt != wrapped.SenderAlt ||
		actual.RecipientAlt != wrapped.RecipientAlt || actual.BroadcastListOwner != wrapped.BroadcastListOwner ||
		!slices.Equal(actual.BroadcastRecipients, wrapped.BroadcastRecipients) || message.GetID() != meta.ID {
		return nil
	}
	if message.GetPortalKey() != meta.Room {
		return nil
	}
	original := raw.Info.Timestamp.UTC()
	return &original
}

func sourceEditEvidence(remote bridgev2.RemoteEvent, network, targetMessageID string) (*SourceEditEvidence, error) {
	if remote == nil || remote.GetType() != bridgev2.RemoteEventEdit {
		return nil, nil
	}

	edit, ok := remote.(*meta.FBEditEvent)
	if !ok || edit == nil {
		return nil, errors.New("unsupported source edit event")
	}
	if network != "facebook_messenger" {
		return nil, errors.New("source edit family does not match network")
	}
	if targetMessageID == "" || len(targetMessageID) > maxSourceEditTargetBytes || strings.ContainsRune(targetMessageID, '\x00') {
		return nil, errors.New("invalid source edit target")
	}
	if string(edit.GetTargetMessage()) != targetMessageID {
		return nil, errors.New("source edit target does not match")
	}
	if edit.EditCount <= 0 {
		return nil, errors.New("source edit count must be positive")
	}

	return &SourceEditEvidence{
		Family: "messenger_ls_edit",
		Token:  strconv.FormatInt(edit.EditCount, 10),
	}, nil
}
