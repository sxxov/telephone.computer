package network

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
)

// Taker is an account's client that takes every message the user sends, each under an id of its own, and records the
// chat of each (ListSentTo). It answers the calls a chat's creation and a send make: a chat with no info but its
// default kind, and the features to send text. Any other call reaches the nil NetworkAPI it embeds, and panics.
type Taker struct {
	bridgev2.NetworkAPI
	mu     sync.Mutex
	sentTo []networkid.PortalKey
}

func (*Taker) Connect(context.Context)                           {}
func (*Taker) Disconnect()                                       {}
func (*Taker) IsLoggedIn() bool                                  { return true }
func (*Taker) LogoutRemote(context.Context)                      {}
func (*Taker) IsThisUser(context.Context, networkid.UserID) bool { return false }

func (*Taker) GetUserInfo(context.Context, *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	return nil, nil
}

func (*Taker) GetChatInfo(context.Context, *bridgev2.Portal) (*bridgev2.ChatInfo, error) {
	return &bridgev2.ChatInfo{}, nil
}

// maxText is the longest text the taker's chats take: WhatsApp's.
const maxText = 65536

func (*Taker) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	return &event.RoomFeatures{MaxTextLength: maxText}
}

func (k *Taker) HandleMatrixMessage(_ context.Context, msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse,
	error,
) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.sentTo = append(k.sentTo, msg.Portal.PortalKey)
	id := networkid.MessageID(fmt.Sprintf("sent-%d", len(k.sentTo)))
	return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: id, Timestamp: time.Now()}}, nil
}

// ListSentTo lists the chat of each message the account took, in turn.
func (k *Taker) ListSentTo() []networkid.PortalKey {
	k.mu.Lock()
	defer k.mu.Unlock()
	return slices.Clone(k.sentTo)
}
