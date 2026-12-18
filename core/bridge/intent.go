package bridge

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"time"

	"go.mau.fi/util/ptr"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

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
	chat, ok := parseChatRoomID(room)
	if !ok {
		return nil, fmt.Errorf("send message: %w", errNotOurs)
	}
	if extra == nil {
		extra = &bridgev2.MatrixSendExtra{}
	}
	evtID := generateUnkeyedEventID()
	// dropped is whether the change deletes content: a redaction always, an edit or the user's reply when the
	// message held options its trigger drops. The write erases then (writeOrErase).
	var dropped bool
	change := func(q *coredb.Queries) error {
		switch parsed := content.Parsed.(type) {
		case *event.RedactionEventContent:
			dropped = true
			if target, ok := parseEventID(parsed.Redacts); ok && target.chat == chat {
				return writeRedaction(ctx, q, target, parsed, content.Raw)
			}
		case *event.ReactionEventContent:
			if meta := extra.ReactionMeta; meta != nil {
				evtID = formatReactionEventID(chat, meta.MessageID, meta.MessagePartID, meta.SenderID, meta.EmojiID)
				if err := writeReaction(ctx, q, chat, meta, parsed, i.user); err != nil {
					return err
				}
				return q.MarkReactionDue(ctx, coredb.MarkReactionDueParams{ChatID: chat, SourceID: string(meta.MessageID),
					Sender: string(meta.SenderID), EmojiID: string(meta.EmojiID)})
			}
		case *event.MessageEventContent:
			if rel := parsed.RelatesTo; rel != nil && rel.Type == event.RelReplace {
				target, ok := parseEventID(rel.EventID)
				if !ok || target.kind != partIDKind || target.chat != chat {
					return nil
				}
				// An edit is no row of its own; its event id is the edited part's.
				evtID = rel.EventID
				var err error
				dropped, err = writePartEdit(ctx, q, target, parsed, content.Raw, extra.Timestamp.UnixMilli())
				return err
			}
			meta := extra.MessageMeta
			if meta == nil {
				// A notice of bridgev2's own, which no network message carries.
				return nil
			}
			evtID = formatPartEventID(chat, meta.ID, meta.PartID)
			if !isTimelineType(evtType) {
				return nil
			}
			arrived, err := startArrivalWrite(ctx, q, chat)
			if err != nil {
				return err
			}
			written, err := arrived.insert(ctx, q, meta, parsed, content.Raw, i.user)
			dropped = arrived.dropped
			if err != nil {
				return err
			}
			if written != 0 {
				if err := q.MarkMessageDue(ctx, coredb.MarkMessageDueParams{Rowid: written,
					Kind: corev1.RowKind_ROW_KIND_MESSAGE}); err != nil {
					return err
				}
			}
			return arrived.updateChat(ctx, q)
		}
		if meta := extra.MessageMeta; meta != nil {
			// A network message of a kind the timeline does not show, such as a poll vote.
			evtID = formatPartEventID(chat, meta.ID, meta.PartID)
		}
		return nil
	}
	err := i.c.writeOrErase(ctx, "send message", func(q *coredb.Queries) (bool, error) {
		dropped = false
		err := change(q)
		return dropped, err
	})
	if err != nil {
		return nil, err
	}
	return &mautrix.RespSendEvent{EventID: evtID}, nil
}

// SendState writes the room state a chat keeps: its title, avatar, kind, capabilities, power levels, and the user's own
// membership.
func (i *intent) SendState(ctx context.Context, room id.RoomID, evtType event.Type, stateKey string, content *event.Content,
	_ time.Time,
) (*mautrix.RespSendEvent, error) {
	chat, ok := parseChatRoomID(room)
	if !ok {
		return nil, fmt.Errorf("send state: %w", errNotOurs)
	}
	var state roomState
	if err := state.readEvent(evtType, stateKey, content.Parsed); err != nil {
		return nil, fmt.Errorf("send state: %w", err)
	}
	err := i.c.write(ctx, "send state", func(q *coredb.Queries) error { return state.write(ctx, q, chat) })
	if err != nil {
		return nil, err
	}
	if evtType == event.StateTombstone {
		i.c.workers.Lock()
		i.c.notifyChatWorkerOfInterruption(chat)
		i.c.workers.Unlock()
	}
	return &mautrix.RespSendEvent{EventID: generateUnkeyedEventID()}, nil
}

// MarkRead is a read up to a message part. The user's read, on any device, reads the chat. A contact's is a receipt.
func (i *intent) MarkRead(ctx context.Context, room id.RoomID, evtID id.EventID, ts time.Time) error {
	chat, ok := parseChatRoomID(room)
	target, isPart := parseEventID(evtID)
	if !ok || !isPart || target.kind != partIDKind || target.chat != chat {
		return nil
	}
	if i.user {
		return i.c.write(ctx, "mark read", func(q *coredb.Queries) error {
			return writeReadToPart(ctx, q, chat, target.message, target.part)
		})
	}
	reader, ok := parseGhostID(i.mxid)
	if !ok {
		return nil
	}
	return i.c.write(ctx, "mark read", func(q *coredb.Queries) error {
		return writeReadBy(ctx, q, chat, string(reader), target, ts.UnixMilli())
	})
}

// MarkUnread is the user marking a chat unread, or no longer, on any device.
func (i *intent) MarkUnread(ctx context.Context, room id.RoomID, unread bool) error {
	chat, ok := parseChatRoomID(room)
	if !ok || !i.user {
		return nil
	}
	return i.c.write(ctx, "mark unread", func(q *coredb.Queries) error {
		return q.MarkChatUnread(ctx, coredb.MarkChatUnreadParams{ID: chat, MarkedUnread: unread})
	})
}

// errNoMedia fails a media call: media reaches the apps from the network on demand, through content URIs this
// side mints for bridgev2's direct media, and is never uploaded here. The one media this side serves is a file the
// user sends from this device (intent.DownloadMedia and intent.DownloadMediaToFile).
var errNoMedia = fmt.Errorf("media is fetched from the network on demand: %w", errors.ErrUnsupported)

// DownloadMedia reads a file the user sends from this device, which the outbox's message event names (formatFileURI),
// from the outbox's media directory (openStaged), for the network's connector to upload. Any other media is the
// network's, and refused (errNoMedia). An error can quote the file's name, so it is a sensitive.Err.
func (i *intent) DownloadMedia(_ context.Context, uri id.ContentURIString, _ *event.EncryptedFileInfo) ([]byte,
	error,
) {
	name, ok := parseFileURI(uri)
	if !ok {
		return nil, errNoMedia
	}
	file, err := openStaged(i.c.media, name)
	if err != nil {
		return nil, sensitive.WrapErr(err)
	}
	data, err := io.ReadAll(file)
	if err := errors.Join(err, file.Close()); err != nil {
		return nil, sensitive.WrapErr(err)
	}
	return data, nil
}

// DownloadMediaToFile hands the network's connector a file the user sends from this device, as DownloadMedia reads it,
// open at its start. A connector that may rewrite the file (writable) gets a copy of its own: WhatsApp's converts a
// photo in place and encrypts its upload over it, and the staged file stays as it was for the user's Retry. The
// connector's error comes back as bridgev2's CallbackError, which it unwraps to tell a file too large from a failed
// upload; the core's own errors can quote the file's name, so they are sensitive.Errs.
func (i *intent) DownloadMediaToFile(ctx context.Context, uri id.ContentURIString, _ *event.EncryptedFileInfo,
	writable bool, read func(*os.File) error,
) error {
	name, ok := parseFileURI(uri)
	if !ok {
		return errNoMedia
	}
	file, err := openStaged(i.c.media, name)
	if err != nil {
		return sensitive.WrapErr(err)
	}
	release := file.Close
	if writable {
		file, release, err = copyStaged(i.c.media, file)
		if err != nil {
			return sensitive.WrapErr(err)
		}
	}
	err = read(file)
	if released := release(); released != nil {
		// The connector is done with the file; a copy left behind goes as the core next starts (SweepStaged).
		i.c.log.ErrorContext(ctx, "a sent file's copy was not deleted", logging.Attr.LogErrClass(released))
	}
	if err != nil {
		return bridgev2.CallbackError{Type: "read", Wrapped: err}
	}
	return nil
}

// copyStaged copies the open staged file staged, which it closes, into a new file in the media directory, where a death
// leaves it to SweepStaged, and returns the copy open for reading and writing at its start, with the function that
// closes and deletes it.
func copyStaged(media string, staged *os.File) (*os.File, func() error, error) {
	file, err := os.CreateTemp(media, "copy-")
	if err != nil {
		return nil, nil, errors.Join(err, staged.Close())
	}
	release := func() error { return errors.Join(file.Close(), os.Remove(file.Name())) }
	_, err = io.Copy(file, staged)
	if err = errors.Join(err, staged.Close()); err == nil {
		_, err = file.Seek(0, io.SeekStart)
	}
	if err != nil {
		return nil, nil, errors.Join(err, release())
	}
	return file, release, nil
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
	return i.writePerson(ctx, "set display name", func(q *coredb.Queries, network, person string) error {
		return q.SetPersonName(ctx, coredb.SetPersonNameParams{Network: network, ID: person, Name: name})
	})
}

// SetAvatarURL is a person's avatar, a content URI this side minted for the network's media, or "" for none.
func (i *intent) SetAvatarURL(ctx context.Context, avatar id.ContentURIString) error {
	return i.writePerson(ctx, "set avatar", func(q *coredb.Queries, network, person string) error {
		return q.SetPersonAvatar(ctx, coredb.SetPersonAvatarParams{Network: network, ID: person, Avatar: string(avatar)})
	})
}

// SetExtraProfileMeta is the rest of a person's profile, of which their row keeps their number.
func (i *intent) SetExtraProfileMeta(ctx context.Context, data any) error {
	p, err := decodeProfile(data)
	if err != nil {
		return fmt.Errorf("set profile meta: %w", err)
	}
	return i.writePerson(ctx, "set profile meta", func(q *coredb.Queries, network, person string) error {
		return q.SetPersonNumber(ctx, coredb.SetPersonNumberParams{Network: network, ID: person, Pn: p.readNumber()})
	})
}

// SetProfile is a person's whole profile, which bridgev2 sets in one call, as this side replaces entire profiles.
func (i *intent) SetProfile(ctx context.Context, data any) error {
	p, err := decodeProfile(data)
	if err != nil {
		return fmt.Errorf("set profile: %w", err)
	}
	return i.writePerson(ctx, "set profile", func(q *coredb.Queries, network, person string) error {
		return q.SetPerson(ctx, coredb.SetPersonParams{Network: network, ID: person, Name: p.matrix.DisplayName,
			Pn: p.readNumber(), Avatar: string(p.matrix.AvatarURL.CUString())})
	})
}

// writePerson writes a ghost's row with fn, given its network and user id. The user's and the bot's profiles keep
// nothing.
func (i *intent) writePerson(ctx context.Context, what string,
	fn func(q *coredb.Queries, network, person string) error,
) error {
	person, ok := parseGhostID(i.mxid)
	if !ok {
		return nil
	}
	network := i.c.readNetworkID()
	return i.c.write(ctx, what, func(q *coredb.Queries) error { return fn(q, network, string(person)) })
}

// profile is what bridgev2 gives of a person's profile, all of it (SetProfile) or its extra meta
// (SetExtraProfileMeta): the Matrix profile's fields, and Beeper's extra ones, their identifiers among them.
type profile struct {
	matrix mautrix.RespUserProfile
	extra  event.BeeperProfileExtra
}

// decodeProfile reads a profile bridgev2 gives as any value that encodes as its JSON, once as each of upstream's types.
func decodeProfile(data any) (profile, error) {
	b, err := json.Marshal(data)
	if err != nil {
		return profile{}, err
	}
	var p profile
	return p, errors.Join(json.Unmarshal(b, &p.matrix), json.Unmarshal(b, &p.extra))
}

func (p profile) readNumber() string { return FindPhoneNumberInIDs(p.extra.Identifiers) }

// CreateRoom makes a portal's chat, on the login that is its receiver, and answers its room id. bridgev2 names the
// portal by the room id it asks for. Whether the chat is shared is the network's fact of its conversation, the same on
// every login's portal of it.
func (i *intent) CreateRoom(ctx context.Context, req *mautrix.ReqCreateRoom) (id.RoomID, error) {
	key, ok := parsePortalRoomID(req.BeeperLocalRoomID)
	if !ok {
		return "", fmt.Errorf("create room: %w", errNotOurs)
	}
	// SplitPortals gives every portal a receiver; one without is no chat of any login's.
	if key.Receiver == "" {
		return "", errors.New("create room: the portal has no receiver")
	}
	var state roomState
	for _, evt := range req.InitialState {
		if err := state.readEvent(evt.Type, ptr.Val(evt.StateKey), evt.Content.Parsed); err != nil {
			return "", fmt.Errorf("create room: %w", err)
		}
	}
	// The room's power levels are no initial state: bridgev2 hands them over as an override, and the members it joins
	// as the invited, so the user is in the room when they are among them.
	if req.PowerLevelOverride != nil {
		if err := state.readPowerLevels(req.PowerLevelOverride); err != nil {
			return "", fmt.Errorf("create room: %w", err)
		}
	}
	state.membership = new(event.MembershipLeave)
	if slices.Contains(req.Invite, UserID) || slices.Contains(req.BeeperInitialMembers, UserID) {
		state.membership = new(event.MembershipJoin)
	}
	network := i.c.readNetworkID()
	var chat int64
	err := i.c.write(ctx, "create room", func(q *coredb.Queries) error {
		account, err := i.c.readLiveAccount(ctx, q, key.Receiver)
		if err != nil {
			return err
		}
		chat, err = q.UpsertChat(ctx, coredb.UpsertChatParams{
			Key:       canon.FormatChatKey(network, string(key.Receiver), string(key.ID)),
			AccountID: account, Kind: ptr.Val(state.kind), Title: ptr.Val(state.title), Avatar: ptr.Val(state.avatar),
			// A room made with no features has none: json.Marshal never makes "".
			Capabilities: cmp.Or(ptr.Val(state.capabilities), "{}"),
			Shared:       i.c.isShared != nil && i.c.isShared(key.ID),
		})
		if err != nil {
			return err
		}
		return state.writeRules(ctx, q, chat)
	})
	if err != nil {
		return "", err
	}
	return formatChatRoomID(chat), nil
}

// DeleteRoom deletes a chat and its rows, as bridgev2 deletes its portal, and erases them. A delete of only the room's
// ghosts keeps it. The delete lets the chat's sends go from the outbox, and a staged file holds the user's media, so
// their files go once it commits, not at the bridge's next start.
//
// A chat whose login bridgev2 has deleted is an unlinked account's, whose chats bridgev2's cleanup deletes one by one
// before the account's erase (account's unlinkAccount) deletes them all in one transaction and one WAL truncation: its
// rows are left to that erase, which a chat erase each would make take seconds, and only its staged files go here.
func (i *intent) DeleteRoom(ctx context.Context, room id.RoomID, puppetsOnly bool) error {
	chat, ok := parseChatRoomID(room)
	if !ok || puppetsOnly {
		return nil
	}
	// The room ID can be reused once the erase commits.
	i.c.workers.Lock()
	defer i.c.workers.Unlock()
	var staged []string
	unlinked := false
	err := i.c.store.Read(ctx, func(q *coredb.Queries) error {
		account, err := q.ReadChatAccount(ctx, chat)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		} else if err != nil {
			return err
		}
		if unlinked = !i.c.holdsLogin(networkid.UserLoginID(account.LoginID)); unlinked {
			staged, err = readStagedNames(ctx, q, chat)
		}
		return err
	})
	if err != nil || unlinked {
		if unlinked {
			// The account's erase deletes the chat, and SQLite may reuse its room ID.
			i.c.typing.clear(chat)
		}
		i.c.deleteStaged(ctx, staged...)
		if unlinked && err == nil {
			i.c.removeChatWorker(chat)
		}
		return err
	}
	err = i.c.commitThenDeleteStaged(ctx, i.c.erase, "delete room", func(q *coredb.Queries) ([]string, error) {
		staged, err := readStagedNames(ctx, q, chat)
		if err != nil {
			return nil, err
		}
		if err := q.DeleteChat(ctx, chat); err != nil {
			return nil, err
		}
		// SQLite may reuse the deleted chat's room ID.
		i.c.typing.clear(chat)
		return staged, nil
	})
	if err == nil {
		i.c.removeChatWorker(chat)
	}
	return err
}

// readStagedNames returns the names of the staged files the chat's sends hold: those in the outbox, and those the user
// can Retry.
func readStagedNames(ctx context.Context, q *coredb.Queries, chat int64) ([]string, error) {
	failed, unknown := store.ReadRetryableStatuses()
	sends, err := q.ListChatStagedSends(ctx, coredb.ListChatStagedSendsParams{ChatID: chat, Failed: failed,
		Unknown: unknown})
	if err != nil {
		return nil, err
	}
	staged := make([]string, len(sends))
	for n, media := range sends {
		if staged[n], err = parseStagedName(media); err != nil {
			return nil, err
		}
	}
	return staged, nil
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
	chat, ok := parseChatRoomID(room)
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
	chat, ok := parseChatRoomID(room)
	if !ok {
		return nil
	}
	return i.c.write(ctx, "mute room", func(q *coredb.Queries) error {
		return q.MuteChat(ctx, coredb.MuteChatParams{ID: chat, MutedUntil: encodeMutedUntil(until)})
	})
}

// encodeMutedUntil encodes a mute's end as the chat stores it: 0 for a chat that is not muted.
func encodeMutedUntil(until time.Time) int64 {
	if until.Before(time.Now()) {
		return 0
	}
	return until.UnixMilli()
}

// GetEvent answers a message part's event from its row, as a connector fetches the message a reply replies to, to
// send the reply with a copy of it: its content, read back from the row as buildContent wrote it, a media part's
// caption or file name as its body. Rooms here keep rows, not events, so no other event is found, nor a part the chat
// no longer holds, nor one deleted for everyone, which keeps no content.
func (i *intent) GetEvent(ctx context.Context, room id.RoomID, evtID id.EventID) (*event.Event, error) {
	chat, ok := parseChatRoomID(room)
	target, isPart := parseEventID(evtID)
	if !ok || !isPart || target.kind != partIDKind || target.chat != chat {
		return nil, nil
	}
	var row coredb.ReadPartContentRow
	err := i.c.store.Read(ctx, func(q *coredb.Queries) error {
		var err error
		row, err = q.ReadPartContent(ctx, coredb.ReadPartContentParams{ChatID: chat,
			SourceID: formatSourceID(target.message), Part: target.part})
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
			return nil, fmt.Errorf("get event: %w", sensitive.WrapErr(err))
		}
	}
	c.Body = cmp.Or(row.Text, c.FileName, c.Body)
	if formatted := row.Markup.String(); formatted != "" {
		c.Format, c.FormattedBody = event.FormatHTML, formatted
	}
	return &event.Event{Type: event.EventMessage, RoomID: room, ID: evtID,
		Content: event.Content{Parsed: c}}, nil
}
