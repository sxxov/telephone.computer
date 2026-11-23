package bridge

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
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
	"telephone.computer/shared/sensitive"
)

// errNoMedia fails a media call: media reaches the apps from the network on demand, through content URIs this side
// mints for bridgev2's direct media, and is never uploaded here. The one media this side serves is a file the user
// sends from this device (DownloadMedia).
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
// or a reaction, which erases. It answers the event id that names the row, which bridgev2 keeps and names it by again.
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
	write := i.c.write
	if _, ok := content.Parsed.(*event.RedactionEventContent); ok {
		write = i.c.erase
	}
	err := write(ctx, "send message", func(q *coredb.Queries) error {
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
				return editPart(ctx, q, target, parsed, content.Raw, extra.Timestamp.UnixMilli())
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
			arrived, err := arrivalsIn(ctx, q, chat)
			if err != nil {
				return err
			}
			if err := arrived.insert(ctx, q, meta, parsed, content.Raw, i.user); err != nil {
				return err
			}
			return arrived.note(ctx, q)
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

// DownloadMedia reads a file the user sends from this device, which the outbox's message event names (fileURI), for
// the network's connector to upload. Any other media is the network's, and refused (errNoMedia).
func (i *intent) DownloadMedia(_ context.Context, uri id.ContentURIString, _ *event.EncryptedFileInfo) ([]byte,
	error,
) {
	path, ok := fileOf(uri)
	if !ok {
		return nil, errNoMedia
	}
	return os.ReadFile(path)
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

// SetDisplayName is a person's one name, as the network's connector composes it.
func (i *intent) SetDisplayName(ctx context.Context, name string) error {
	return i.person(ctx, "set display name", func(q *coredb.Queries, network, person string) error {
		return q.SetPersonName(ctx, coredb.SetPersonNameParams{Network: network, ID: person, Name: name})
	})
}

// SetAvatarURL is a person's avatar, a content URI this side minted for the network's media, or "" for none.
func (i *intent) SetAvatarURL(ctx context.Context, avatar id.ContentURIString) error {
	return i.person(ctx, "set avatar", func(q *coredb.Queries, network, person string) error {
		return q.SetPersonAvatar(ctx, coredb.SetPersonAvatarParams{Network: network, ID: person, Avatar: string(avatar)})
	})
}

// SetExtraProfileMeta is the rest of a person's profile, of which their row keeps their number.
func (i *intent) SetExtraProfileMeta(ctx context.Context, data any) error {
	p, err := profileOf(data)
	if err != nil {
		return fmt.Errorf("set profile meta: %w", err)
	}
	return i.person(ctx, "set profile meta", func(q *coredb.Queries, network, person string) error {
		return q.SetPersonNumber(ctx, coredb.SetPersonNumberParams{Network: network, ID: person, Pn: p.number()})
	})
}

// SetProfile is a person's whole profile, which bridgev2 sets in one call, as this side replaces entire profiles.
func (i *intent) SetProfile(ctx context.Context, data any) error {
	p, err := profileOf(data)
	if err != nil {
		return fmt.Errorf("set profile: %w", err)
	}
	return i.person(ctx, "set profile", func(q *coredb.Queries, network, person string) error {
		return q.SetPerson(ctx, coredb.SetPersonParams{Network: network, ID: person, Name: p.matrix.DisplayName,
			Pn: p.number(), Avatar: string(p.matrix.AvatarURL.CUString())})
	})
}

// person writes a ghost's row with fn, given its network and user id. The user's and the bot's profiles keep nothing.
func (i *intent) person(ctx context.Context, what string,
	fn func(q *coredb.Queries, network, person string) error,
) error {
	person, ok := ghostOf(i.mxid)
	if !ok {
		return nil
	}
	network := i.c.network()
	return i.c.write(ctx, what, func(q *coredb.Queries) error { return fn(q, network, string(person)) })
}

// profile is what bridgev2 gives of a person's profile, all of it (SetProfile) or its extra meta
// (SetExtraProfileMeta): the Matrix profile's fields, and Beeper's extra ones, their identifiers among them.
type profile struct {
	matrix mautrix.RespUserProfile
	extra  event.BeeperProfileExtra
}

// profileOf reads a profile bridgev2 gives as any value that encodes as its JSON, once as each of upstream's types.
func profileOf(data any) (profile, error) {
	b, err := json.Marshal(data)
	if err != nil {
		return profile{}, err
	}
	var p profile
	return p, errors.Join(json.Unmarshal(b, &p.matrix), json.Unmarshal(b, &p.extra))
}

// number is the person's phone number, as Number reads it from their identifiers.
func (p profile) number() string { return Number(p.extra.Identifiers) }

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

// DeleteRoom deletes a chat and its rows, as bridgev2 deletes its portal, and erases them. A delete of only the room's
// ghosts keeps it.
func (i *intent) DeleteRoom(ctx context.Context, room id.RoomID, puppetsOnly bool) error {
	chat, ok := chatOf(room)
	if !ok || puppetsOnly {
		return nil
	}
	return i.c.erase(ctx, "delete room", func(q *coredb.Queries) error { return q.DeleteChat(ctx, chat) })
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

// GetEvent answers a message part's event from its row, as a connector fetches the message a reply replies to, to
// send the reply with a copy of it: its content, read back from the row as contentOf wrote it, a media part's caption
// or file name as its body. Rooms here keep rows, not events, so no other event is found, nor a part
// the chat no longer holds, nor one deleted for everyone, which keeps no content.
func (i *intent) GetEvent(ctx context.Context, room id.RoomID, evtID id.EventID) (*event.Event, error) {
	chat, ok := chatOf(room)
	target, isPart := eventOf(evtID)
	if !ok || !isPart || target.kind != partEvent || target.chat != chat {
		return nil, nil
	}
	var row coredb.PartContentRow
	err := i.c.store.Read(ctx, func(q *coredb.Queries) error {
		var err error
		row, err = q.PartContent(ctx, coredb.PartContentParams{ChatID: chat, SourceID: sourceID(target.message),
			Part: target.part})
		return err
	})
	if errors.Is(err, sql.ErrNoRows) || err == nil && row.Deleted {
		return nil, nil
	} else if err != nil {
		return nil, fmt.Errorf("get event: %w", err)
	}
	c := &event.MessageEventContent{MsgType: event.MsgText}
	if row.MediaJson != "" {
		if err := json.Unmarshal([]byte(row.MediaJson), c); err != nil {
			return nil, fmt.Errorf("get event: %w", sensitive.NewErr(err))
		}
	}
	c.Body = cmp.Or(row.Text, c.FileName, c.Body)
	if formatted := row.Markup.String(); formatted != "" {
		c.Format, c.FormattedBody = event.FormatHTML, formatted
	}
	return &event.Event{Type: event.EventMessage, RoomID: room, ID: evtID,
		Content: event.Content{Parsed: c}}, nil
}
