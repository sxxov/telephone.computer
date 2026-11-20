package store

import (
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// chatKind is a chat's kind as every read of a chat names it: direct for a chat with one person (bridgev2's
// RoomTypeDM), else a group.
func chatKind(direct bool) corev1.ChatKind {
	if direct {
		return corev1.ChatKind_CHAT_KIND_DIRECT
	}
	return corev1.ChatKind_CHAT_KIND_GROUP
}

// muteEnd is when a chat whose mute ends at mutedUntil (chat.muted_until) stops being muted, as seen at now: that
// instant while the chat is muted, and the zero time when it is not. A chat is muted while this is not zero, and a
// read of it changes by the clock at this instant.
func muteEnd(mutedUntil int64, now time.Time) time.Time {
	if mutedUntil <= now.UnixMilli() {
		return time.Time{}
	}
	return time.UnixMilli(mutedUntil)
}

// earliest is the earlier of two instants a read changes at by the clock, where the zero time is never.
func earliest(a, b time.Time) time.Time {
	if a.IsZero() || (!b.IsZero() && b.Before(a)) {
		return b
	}
	return a
}
