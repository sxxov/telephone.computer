package bridge

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"os"
	"time"

	"go.mau.fi/util/ptr"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
)

// errNoMedia fails a media call: media reaches the apps from the network on demand, through content URIs this side
// mints for bridgev2's direct media, and is never uploaded here.
var errNoMedia = fmt.Errorf("media is fetched from the network on demand: %w", errors.ErrUnsupported)

// intent is bridgev2's MatrixAPI for one Matrix user: the bridge bot, a person on the network (a ghost), or the user,
// whom bridgev2 sends as for what any of their logins did.
type intent struct {
	c    *Connector
	mxid id.UserID
	// user is set for the user's own intent: what it sends is from_me.
	user bool
}

var _ bridgev2.MatrixAPI = (*intent)(nil)

func (i *intent) GetMXID() id.UserID { return i.mxid }

// IsDoublePuppet reports whether this is the user's intent, which bridgev2 records on each message it sends as.
func (i *intent) IsDoublePuppet() bool { return i.user }

// SendMessage writes what bridgev2 sends to a room: a new message part, an edit, a reaction, or a redaction of a part
// or a reaction. It answers the event id that names the row, which bridgev2 keeps and names it by again.
func (i *intent) SendMessage(ctx context.Context, room id.RoomID, evtType event.Type, content *event.Content,
	extra *bridgev2.MatrixSendExtra,
) (*mautrix.RespSendEvent, error) {
	chat, ok := chatOf(room)
	if !ok {
		return nil, fmt.Errorf("send message: %w", errNotOurs)
	}
	if extra == nil {
		extra = &bridgev2.MatrixSendExtra{}
	}
	evtID := otherEventID()
	err := i.c.write(ctx, "send message", func(q *coredb.Queries) error {
		switch parsed := content.Parsed.(type) {
		case *event.RedactionEventContent:
			if target, ok := eventOf(parsed.Redacts); ok && target.chat == chat {
				return redact(ctx, q, target)
			}
		case *event.ReactionEventContent:
			if meta := extra.ReactionMeta; meta != nil {
				evtID = reactionEventID(chat, meta.MessageID, meta.MessagePartID, meta.SenderID, meta.EmojiID)
				return upsertReaction(ctx, q, chat, meta, parsed)
			}
		case *event.MessageEventContent:
			if rel := parsed.RelatesTo; rel != nil && rel.Type == event.RelReplace {
				target, ok := eventOf(rel.EventID)
				if !ok || target.kind != partEvent || target.chat != chat {
					return nil
				}
				// An edit is no row of its own; its event id is the edited part's.
				evtID = rel.EventID
				return editPart(ctx, q, target, parsed, extra.Timestamp.UnixMilli())
			}
			meta := extra.MessageMeta
			if meta == nil {
				// A notice of bridgev2's own, which no network message carries.
				return nil
			}
			evtID = partEventID(chat, meta.ID, meta.PartID)
			if !timeline(evtType) {
				return nil
			}
			inserted, err := insertPart(ctx, q, chat, meta, parsed, i.user)
			if err != nil || !inserted {
				return err
			}
			var arrived arrivals
			arrived.add(meta, i.user)
			return arrived.note(ctx, q, chat)
		}
		if meta := extra.MessageMeta; meta != nil {
			// A network message of a kind the timeline does not show, such as a poll vote.
			evtID = partEventID(chat, meta.ID, meta.PartID)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &mautrix.RespSendEvent{EventID: evtID}, nil
}

// SendState writes the room state a chat keeps: its title, avatar, kind and capabilities.
func (i *intent) SendState(ctx context.Context, room id.RoomID, evtType event.Type, _ string, content *event.Content,
	_ time.Time,
) (*mautrix.RespSendEvent, error) {
	chat, ok := chatOf(room)
	if !ok {
		return nil, fmt.Errorf("send state: %w", errNotOurs)
	}
	var state roomState
	if err := state.take(evtType, content.Parsed); err != nil {
		return nil, fmt.Errorf("send state: %w", err)
	}
	err := i.c.write(ctx, "send state", func(q *coredb.Queries) error { return state.write(ctx, q, chat) })
	if err != nil {
		return nil, err
	}
	return &mautrix.RespSendEvent{EventID: otherEventID()}, nil
}

// MarkRead is a read up to a message part. The user's read, on any device, reads the chat. A contact's is a receipt.
func (i *intent) MarkRead(ctx context.Context, room id.RoomID, evtID id.EventID, ts time.Time) error {
	chat, ok := chatOf(room)
	target, isPart := eventOf(evtID)
	if !ok || !isPart || target.kind != partEvent || target.chat != chat {
		return nil
	}
	if i.user {
		return i.c.write(ctx, "mark read", func(q *coredb.Queries) error {
			return readTo(ctx, q, chat, target.message, target.part)
		})
	}
	reader, ok := ghostOf(i.mxid)
	if !ok {
		return nil
	}
	return i.c.write(ctx, "mark read", func(q *coredb.Queries) error {
		return readBy(ctx, q, chat, string(reader), target, ts.UnixMilli())
	})
}

// MarkUnread is the user marking a chat unread, or no longer, on any device.
func (i *intent) MarkUnread(ctx context.Context, room id.RoomID, unread bool) error {
	chat, ok := chatOf(room)
	if !ok || !i.user {
		return nil
	}
	return i.c.write(ctx, "mark unread", func(q *coredb.Queries) error {
		return q.MarkChatUnread(ctx, coredb.MarkChatUnreadParams{ID: chat, MarkedUnread: unread})
	})
}

// MarkTyping keeps nothing: typing is not stored.
func (i *intent) MarkTyping(context.Context, id.RoomID, bridgev2.TypingType, time.Duration) error {
	return nil
}

func (i *intent) DownloadMedia(context.Context, id.ContentURIString, *event.EncryptedFileInfo) ([]byte, error) {
	return nil, errNoMedia
}

func (i *intent) DownloadMediaToFile(context.Context, id.ContentURIString, *event.EncryptedFileInfo, bool,
	func(*os.File) error,
) error {
	return errNoMedia
}

func (i *intent) UploadMedia(context.Context, id.RoomID, []byte, string, string) (id.ContentURIString,
	*event.EncryptedFileInfo, error,
) {
	return "", nil, errNoMedia
}

func (i *intent) UploadMediaStream(context.Context, id.RoomID, int64, bool, bridgev2.FileStreamCallback) (
	id.ContentURIString, *event.EncryptedFileInfo, error,
) {
	return "", nil, errNoMedia
}

// SetDisplayName, SetAvatarURL, SetExtraProfileMeta and SetProfile keep nothing yet: a person's row takes the one
// name bridgev2 gives, which core.sqlite's person table has no column for until its migration.
func (i *intent) SetDisplayName(context.Context, string) error { return nil }

func (i *intent) SetAvatarURL(context.Context, id.ContentURIString) error { return nil }

func (i *intent) SetExtraProfileMeta(context.Context, any) error { return nil }

func (i *intent) SetProfile(context.Context, any) error { return nil }

// CreateRoom makes a portal's chat, on the login that sees it, and answers its room id. bridgev2 names the portal by
// the room id it asks for. A shared portal has no receiver, and is the chat of the login it was made for.
// It relies on portal.CapState.Source, set just before Bot.CreateRoom (v0.31.0 bridgev2/portal.go:5383), for now.
func (i *intent) CreateRoom(ctx context.Context, req *mautrix.ReqCreateRoom) (id.RoomID, error) {
	key, ok := portalOf(req.BeeperLocalRoomID)
	if !ok {
		return "", fmt.Errorf("create room: %w", errNotOurs)
	}
	login := key.Receiver
	if login == "" {
		portal, err := i.c.bridge.GetExistingPortalByKey(ctx, key)
		if err != nil {
			return "", fmt.Errorf("create room: %w", err)
		}
		if portal != nil {
			login = portal.CapState.Source
		}
	}
	if login == "" {
		return "", errors.New("create room: no login sees the portal")
	}
	var state roomState
	for _, evt := range req.InitialState {
		if err := state.take(evt.Type, evt.Content.Parsed); err != nil {
			return "", fmt.Errorf("create room: %w", err)
		}
	}
	network := i.c.network()
	var chat int64
	err := i.c.write(ctx, "create room", func(q *coredb.Queries) error {
		account, err := q.Account(ctx, coredb.AccountParams{Network: network, LoginID: string(login)})
		if err != nil {
			return err
		}
		chat, err = q.UpsertChat(ctx, coredb.UpsertChatParams{
			Key: chatkey.Of(network, string(login), string(key.ID)), AccountID: account, Kind: ptr.Val(state.kind),
			Title: ptr.Val(state.title), Avatar: ptr.Val(state.avatar),
			// A room made with no features has none: json.Marshal never makes "".
			Capabilities: cmp.Or(ptr.Val(state.capabilities), "{}"),
			Shared:       key.Receiver == "",
		})
		return err
	})
	if err != nil {
		return "", err
	}
	return roomID(chat), nil
}

// DeleteRoom deletes a chat and its rows, as bridgev2 deletes its portal. A delete of only the room's ghosts keeps it.
func (i *intent) DeleteRoom(ctx context.Context, room id.RoomID, puppetsOnly bool) error {
	chat, ok := chatOf(room)
	if !ok || puppetsOnly {
		return nil
	}
	return i.c.write(ctx, "delete room", func(q *coredb.Queries) error { return q.DeleteChat(ctx, chat) })
}

// EnsureJoined has nothing to do: rooms here have no membership.
func (i *intent) EnsureJoined(context.Context, id.RoomID, ...bridgev2.EnsureJoinedParams) error {
	return nil
}

// EnsureInvited has nothing to do: rooms here have no membership.
func (i *intent) EnsureInvited(context.Context, id.RoomID, id.UserID) error { return nil }

// TagRoom sets the chat's one tag, as bridgev2 bridges the network's: PinnedTag pins it, ArchiveTag archives it, and
// any other tag, or none, does neither.
func (i *intent) TagRoom(ctx context.Context, room id.RoomID, tag event.RoomTag, isTagged bool) error {
	chat, ok := chatOf(room)
	if !ok {
		return nil
	}
	return i.c.write(ctx, "tag room", func(q *coredb.Queries) error {
		switch {
		case isTagged && tag == PinnedTag:
			return q.PinChat(ctx, chat)
		case isTagged && tag == ArchiveTag:
			return q.ArchiveChat(ctx, chat)
		}
		return q.UntagChat(ctx, chat)
	})
}

// MuteRoom mutes a chat until a time; a time already past unmutes it.
func (i *intent) MuteRoom(ctx context.Context, room id.RoomID, until time.Time) error {
	chat, ok := chatOf(room)
	if !ok {
		return nil
	}
	return i.c.write(ctx, "mute room", func(q *coredb.Queries) error {
		return q.MuteChat(ctx, coredb.MuteChatParams{ID: chat, MutedUntil: mutedUntil(until)})
	})
}

// GetEvent has no events to answer: rooms here keep rows, not events.
func (i *intent) GetEvent(context.Context, id.RoomID, id.EventID) (*event.Event, error) {
	return nil, fmt.Errorf("get event: %w", errors.ErrUnsupported)
}
