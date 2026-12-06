package store

import (
	"context"
	"encoding/json"
	"fmt"

	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// ReadChatFeatures returns the room features the source last stated for the chat with the id, as the Matrix side
// stored them. A chat that has none yet states nothing, and every capability it holds is then false. The limits a
// later action checks (an edit's or a delete's longest age, a kind's largest file) are read from the same value.
func (s *Store) ReadChatFeatures(ctx context.Context, chat int64) (features *event.RoomFeatures, err error) {
	err = s.Read(ctx, func(q *coredb.Queries) error {
		stored, err := q.ReadChatCapabilities(ctx, chat)
		if err != nil {
			return err
		}
		features, err = parseChatFeatures(stored)
		return err
	})
	return features, err
}

// parseChatFeatures reads the JSON of mautrix's event.RoomFeatures that a chat's capabilities column holds.
func parseChatFeatures(stored string) (*event.RoomFeatures, error) {
	features := &event.RoomFeatures{}
	if err := json.Unmarshal([]byte(stored), features); err != nil {
		return nil, fmt.Errorf("read a chat's room features: %w", err)
	}
	return features, nil
}

// HasFeaturesForKind reports whether features state that the chat takes a file sent as kind: it lists the kind with
// a file type it takes, in full or in part.
func HasFeaturesForKind(features *event.RoomFeatures, kind corev1.AttachmentKind) bool {
	var msgType event.CapabilityMsgType
	switch kind {
	case corev1.AttachmentKind_ATTACHMENT_KIND_FILE:
		msgType = event.MsgFile
	case corev1.AttachmentKind_ATTACHMENT_KIND_IMAGE:
		msgType = event.MsgImage
	case corev1.AttachmentKind_ATTACHMENT_KIND_VIDEO:
		msgType = event.MsgVideo
	case corev1.AttachmentKind_ATTACHMENT_KIND_AUDIO:
		msgType = event.MsgAudio
	case corev1.AttachmentKind_ATTACHMENT_KIND_VOICE:
		msgType = event.CapMsgVoice
	case corev1.AttachmentKind_ATTACHMENT_KIND_UNSPECIFIED:
		return false
	}
	file := features.File[msgType]
	if file == nil {
		return false
	}
	for _, level := range file.MimeTypes {
		if level.Partial() {
			return true
		}
	}
	return false
}
