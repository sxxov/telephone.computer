//go:build fakeconnector

package fakeconnector

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"go.mau.fi/util/ptr"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
)

// client is one paired login. Connect replays the script into the bridge;
// the bridge drops messages it already has, so a reconnect adds nothing.
type client struct {
	network  *Network
	login    *bridgev2.UserLogin
	pairedAt time.Time

	mu     sync.Mutex
	cancel context.CancelFunc
	done   chan struct{}
	err    error
}

var _ bridgev2.NetworkAPI = (*client)(nil)

func newClient(network *Network, login *bridgev2.UserLogin, pairedAt time.Time) *client {
	return &client{network: network, login: login, pairedAt: pairedAt}
}

func (source *client) Connect(context.Context) {
	source.mu.Lock()
	defer source.mu.Unlock()
	if source.done != nil {
		return
	}
	ctx, cancel := context.WithCancel(source.network.bridge.BackgroundCtx)
	source.cancel, source.done = cancel, make(chan struct{})
	source.login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnected})
	go func() {
		err := source.replay(ctx)
		source.mu.Lock()
		source.err = err
		close(source.done)
		source.mu.Unlock()
	}()
}

// Replayed waits until Connect has put every scripted message into the
// bridge and reports the first failure.
func (source *client) Replayed(ctx context.Context) error {
	source.mu.Lock()
	done := source.done
	source.mu.Unlock()
	if done == nil {
		return errors.New("fake source is not connected")
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-done:
	}
	source.mu.Lock()
	defer source.mu.Unlock()
	return source.err
}

func (source *client) Disconnect() {
	source.mu.Lock()
	cancel, done := source.cancel, source.done
	source.mu.Unlock()
	if cancel != nil {
		cancel()
		<-done
	}
}

func (source *client) IsLoggedIn() bool { return true }

func (source *client) LogoutRemote(context.Context) { source.Disconnect() }

func (source *client) IsThisUser(_ context.Context, userID networkid.UserID) bool {
	return userID == networkid.UserID(source.login.ID)
}

func (source *client) GetChatInfo(ctx context.Context, portal *bridgev2.Portal) (*bridgev2.ChatInfo, error) {
	item, ok := scriptChat(portal.ID)
	if !ok {
		return nil, errors.New("the fake source has no such chat")
	}
	return source.chatInfo(ctx, item)
}

func (source *client) GetUserInfo(ctx context.Context, ghost *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	who, ok := scriptPerson(ghost.ID)
	if !ok {
		return nil, nil
	}
	return source.userInfo(ctx, who)
}

// userInfo is what WhatsApp tells the bridge about a person: the name the
// connector's template gives, their number when known, and their photo.
func (source *client) userInfo(ctx context.Context, who person) (*bridgev2.UserInfo, error) {
	info := &bridgev2.UserInfo{Name: ptr.Ptr(who.name())}
	if who.phone != "" {
		info.Identifiers = []string{"tel:" + who.phone}
	}
	if photo, ok := avatars[who.id]; ok {
		avatar, err := source.network.avatar(ctx, &photo)
		if err != nil {
			return nil, err
		}
		info.Avatar = avatar
	}
	return info, nil
}

// GetCapabilities admits the attachments an end-to-end build sends: any
// image, video, audio or file type with a caption, a location, replies, and
// reactions with any emoji (the palette of a message's menu shows only for a
// chat whose source takes them).
func (source *client) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	files := func(pattern string) *event.FileFeatures {
		return &event.FileFeatures{
			MimeTypes: map[string]event.CapabilitySupportLevel{pattern: event.CapLevelFullySupported},
			Caption:   event.CapLevelFullySupported, MaxSize: 1 << 30,
		}
	}
	return &event.RoomFeatures{
		File: map[event.CapabilityMsgType]*event.FileFeatures{
			event.MsgImage: files("image/*"), event.MsgVideo: files("video/*"),
			event.MsgAudio: files("audio/*"), event.MsgFile: files("*/*"),
		},
		LocationMessage: event.CapLevelFullySupported,
		Reply:           event.CapLevelFullySupported,
		Reaction:        event.CapLevelFullySupported,
	}
}

// PreHandleMatrixReaction names the reaction as the account's own, by its emoji.
func (source *client) PreHandleMatrixReaction(_ context.Context, msg *bridgev2.MatrixReaction) (bridgev2.MatrixReactionPreResponse, error) {
	return bridgev2.MatrixReactionPreResponse{
		SenderID: networkid.UserID(source.login.ID),
		Emoji:    msg.Content.RelatesTo.Key,
	}, nil
}

// HandleMatrixReaction takes the reaction: the fake source keeps nothing but what the runtime records.
func (source *client) HandleMatrixReaction(context.Context, *bridgev2.MatrixReaction) (*database.Reaction, error) {
	return &database.Reaction{}, nil
}

// HandleMatrixReactionRemove takes the reaction back.
func (source *client) HandleMatrixReactionRemove(context.Context, *bridgev2.MatrixReactionRemove) error {
	return nil
}

// HandleMatrixMessage is never the send path: the runtime sends through its
// own durable command (Network.Deliver).
func (source *client) HandleMatrixMessage(context.Context, *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
	return nil, errors.New("the fake source takes sends only through the runtime")
}

func (source *client) chatInfo(ctx context.Context, item chat) (*bridgev2.ChatInfo, error) {
	members := bridgev2.ChatMemberMap{}
	members.Set(bridgev2.ChatMember{
		EventSender: bridgev2.EventSender{IsFromMe: true, Sender: networkid.UserID(source.login.ID), SenderLogin: source.login.ID},
		Membership:  event.MembershipJoin,
	})
	for _, who := range item.people {
		info, err := source.userInfo(ctx, who)
		if err != nil {
			return nil, err
		}
		members.Set(bridgev2.ChatMember{
			EventSender: bridgev2.EventSender{Sender: who.id},
			Membership:  event.MembershipJoin,
			UserInfo:    info,
		})
	}
	info := &bridgev2.ChatInfo{
		Type:    ptr.Ptr(item.roomType()),
		Members: &bridgev2.ChatMemberList{IsFull: true, MemberMap: members},
	}
	if item.direct {
		info.Members.OtherUserID = item.people[0].id
		return info, nil
	}
	info.Name = ptr.Ptr(item.name)
	avatar, err := source.network.avatar(ctx, item.avatar)
	info.Avatar = avatar
	return info, err
}

func (source *client) sender(from person) bridgev2.EventSender {
	if from.id == ownLID {
		return bridgev2.EventSender{IsFromMe: true, Sender: networkid.UserID(from.id), SenderLogin: source.login.ID}
	}
	if from.id == me {
		return bridgev2.EventSender{IsFromMe: true, Sender: networkid.UserID(source.login.ID), SenderLogin: source.login.ID}
	}
	return bridgev2.EventSender{Sender: from.id}
}

// replay sends the script as WhatsApp sends a history: in chunks, each chunk's
// chats and then their messages in order (history.go). The bridge handles each
// queued event before QueueRemoteEvent returns.
func (source *client) replay(ctx context.Context) error {
	source.network.history.set(func(history *History) { *history = History{} })
	if err := source.storeContacts(ctx); err != nil {
		return err
	}
	gap, resend := time.Duration(0), time.Duration(0)
	if source.freshReplay(ctx) {
		gap, resend = ChunkGap, ResendGap
	}
	chunks := historyChunks(len(script))
	for number, group := range chunks {
		if err := source.network.chunkLands(ctx, number, len(chunks), len(group), gap, resend); err != nil {
			return err
		}
		for _, chatIndex := range group {
			if err := source.replayChat(ctx, chatIndex); err != nil {
				return err
			}
		}
		source.network.chunkMade(len(group))
	}
	return nil
}

// replayChat queues one scripted chat, then its messages in order.
func (source *client) replayChat(ctx context.Context, chatIndex int) error {
	item := script[chatIndex]
	key := networkid.PortalKey{ID: item.id, Receiver: source.login.ID}
	last := item.latest(source.pairedAt)
	info, err := source.chatInfo(ctx, item)
	if err != nil {
		return err
	}
	if err := source.queue(ctx, &simplevent.ChatResync{
		EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, PortalKey: key, CreatePortal: true, Timestamp: last},
		ChatInfo:  info, LatestMessageTS: last,
	}); err != nil {
		return err
	}
	for index, entry := range item.lines {
		if err := source.queue(ctx, source.message(chatIndex+1, item, index+1, entry, key)); err != nil {
			return err
		}
	}
	return source.queueReceipts(ctx, chatIndex+1, item, key)
}

// queueReceipts tells what the source says of the user's messages: delivered and read, in a direct chat by the other
// person and in a group by whoever read.
func (source *client) queueReceipts(ctx context.Context, chatIndex int, item chat, key networkid.PortalKey) error {
	for _, one := range item.receipts {
		from := item.people[0]
		if one.from != nil {
			from = *one.from
		}
		var targets []networkid.MessageID
		for index, entry := range item.lines[:one.upTo] {
			if entry.from.id == me || entry.from.id == ownLID {
				targets = append(targets, messageID(chatIndex, item, index+1, source.login.ID))
			}
		}
		kind := bridgev2.RemoteEventDeliveryReceipt
		if one.read {
			kind = bridgev2.RemoteEventReadReceipt
		}
		at := item.lines[one.upTo-1].at(source.pairedAt).Add(time.Duration(one.afterMinutes) * time.Minute)
		if err := source.queue(ctx, &simplevent.Receipt{
			EventMeta: simplevent.EventMeta{Type: kind, PortalKey: key, Sender: source.sender(from), Timestamp: at},
			Targets:   targets,
		}); err != nil {
			return err
		}
	}
	return nil
}

func (source *client) message(chatIndex int, item chat, index int, entry line, key networkid.PortalKey) bridgev2.RemoteEvent {
	var replyTo *networkid.MessageOptionalPartID
	if entry.replyTo > 0 {
		replyTo = &networkid.MessageOptionalPartID{MessageID: messageID(chatIndex, item, entry.replyTo, source.login.ID)}
	}
	return &simplevent.Message[string]{
		EventMeta: simplevent.EventMeta{
			Type: bridgev2.RemoteEventMessage, PortalKey: key, CreatePortal: true,
			Sender: source.sender(entry.from), Timestamp: entry.at(source.pairedAt),
		},
		ID:   messageID(chatIndex, item, index, source.login.ID),
		Data: entry.text,
		ConvertMessageFunc: func(ctx context.Context, _ *bridgev2.Portal, _ bridgev2.MatrixAPI, _ string) (*bridgev2.ConvertedMessage, error) {
			part := &bridgev2.ConvertedMessagePart{
				Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText, Body: entry.text},
			}
			if photo, ok := item.photos[index]; ok {
				var err error
				if part, err = source.network.photoPart(ctx, photo, entry.text); err != nil {
					return nil, err
				}
			}
			return &bridgev2.ConvertedMessage{ReplyTo: replyTo, Parts: []*bridgev2.ConvertedMessagePart{part}}, nil
		},
	}
}

func (source *client) queue(ctx context.Context, evt bridgev2.RemoteEvent) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	result := source.login.QueueRemoteEvent(evt)
	if !result.Success {
		return fmt.Errorf("fake source event %s not handled: %w", evt.GetType(), result.Error)
	}
	return nil
}
