package store

import (
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// BuildChatCapabilities returns what features let the user do in a chat, as the apps draw it and the core gates a
// send by it. A capability the source states at most as unsupported is false, and so is every one it does not state:
// the zero level is mautrix's Unsupported. The features carry nothing about whether the account may post in the chat,
// which the source sets in the room (its membership and power levels), so Send is what rights say.
func BuildChatCapabilities(features *event.RoomFeatures, rights PostingRights) *corev1.ChatCapabilities {
	return &corev1.ChatCapabilities{
		Send:              rights.CanPost(),
		Reply:             features.Reply.Partial(),
		Edit:              features.Edit.Partial(),
		DeleteForEveryone: features.Delete.Partial(),
		React:             features.Reaction.Partial(),
		Attach: HasFeaturesForKind(features, corev1.AttachmentKind_ATTACHMENT_KIND_FILE) ||
			HasFeaturesForKind(features, corev1.AttachmentKind_ATTACHMENT_KIND_IMAGE) ||
			HasFeaturesForKind(features, corev1.AttachmentKind_ATTACHMENT_KIND_VIDEO),
		Voice:         HasFeaturesForKind(features, corev1.AttachmentKind_ATTACHMENT_KIND_VOICE),
		MaxTextLength: uint32(max(features.MaxTextLength, 0)),
	}
}
