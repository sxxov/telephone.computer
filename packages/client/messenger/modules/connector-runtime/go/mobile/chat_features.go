package mobile

import (
	"context"
	"errors"
	"slices"
	"strings"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/readmodel"
)

// What a chat's source lets the person do in it (M14). Like the send
// capability (send_capability.go), the answer is the connector's own room
// features for the chat, read where a send reads them, combined with the
// chat's saved state: the group's description and timer and its power levels.
// A feature the connector does not report is absent, so the screen shows
// nothing for it. Only WhatsApp's connector sets the group's permissions, and
// stars are written to WhatsApp's app state, so the rows that depend on either
// are WhatsApp's alone.

// chatFacts are the parts of the answer that need the source's own client.
type chatFacts struct {
	// appState is true when the account holds a key to write WhatsApp's app
	// state, which a star does; the primary phone shares one after pairing.
	appState bool
}

// encryptionOf is `end_to_end` where the source says the chat is: every
// WhatsApp chat, and a Messenger chat whose room features are the encrypted
// variants (mautrix-meta names them "+e2e"). Instagram says nothing.
func encryptionOf(network string, features *event.RoomFeatures) *string {
	end := "end_to_end"
	if network == "whatsapp" || (network == "facebook_messenger" && strings.Contains(features.ID, "+e2e")) {
		return &end
	}
	return nil
}

// reportsTopic is whether the room features list a topic among the state the
// chat takes.
func reportsTopic(features *event.RoomFeatures) bool {
	topic := features.State[event.StateTopic.Type]
	return topic != nil && topic.Level.Partial()
}

func disappearingOf(features *event.RoomFeatures, settings readmodel.RoomSettings) *chatDisappearing {
	if features.DisappearingTimer == nil {
		return nil
	}
	options := make([]int64, 0, len(features.DisappearingTimer.Timers))
	for _, timer := range features.DisappearingTimer.Timers {
		options = append(options, timer.Milliseconds())
	}
	slices.Sort(options)
	return &chatDisappearing{TimerMs: settings.DisappearTimer.Milliseconds(), Options: options}
}

func audience(level int) string {
	if level >= readmodel.AdminLevel {
		return "admins"
	}
	return "members"
}

// permissionsOf says what the linked account is in a WhatsApp group and who
// may edit its info and send: the levels the connector saved for the room.
func permissionsOf(settings readmodel.RoomSettings) *chatPermissions {
	levels := settings.Levels
	if !settings.Group || !levels.Known {
		return nil
	}
	role := "member"
	if levels.LevelOf(string(localmatrix.OwnerID)) >= readmodel.AdminLevel {
		role = "admin"
	}
	return &chatPermissions{Role: role, EditInfo: audience(levels.EventLevel(event.StateTopic.Type)),
		Send: audience(levels.EventLevel(event.EventMessage.Type))}
}

// admin is whether the linked account may administer the group.
func admin(settings readmodel.RoomSettings) bool {
	return settings.Levels.Known && settings.Levels.LevelOf(string(localmatrix.OwnerID)) >= readmodel.AdminLevel
}

// chatFeaturesOf combines the connector's room features for a chat with its
// saved state. `report` is false everywhere: no connector can report a group
// to its source.
func chatFeaturesOf(network string, features *event.RoomFeatures, settings readmodel.RoomSettings, facts chatFacts) readChatFeaturesResponse {
	var response readChatFeaturesResponse
	if features == nil || !settings.Found {
		return response
	}
	whatsapp, group := network == "whatsapp", settings.Group
	// A description is shown where the connector says the chat has one: its
	// room features list the topic. (A direct chat's topic is the bridge's
	// own placeholder, and a Messenger or Instagram group has none.)
	if group && settings.Topic != "" && reportsTopic(features) {
		response.Description = &settings.Topic
	}
	response.Disappearing = disappearingOf(features, settings)
	response.Encryption = encryptionOf(network, features)
	if whatsapp && group {
		response.Permissions = permissionsOf(settings)
		response.Invite = admin(settings) && features.MemberActions[event.MemberActionInvite].Partial()
		response.Leave = features.MemberActions[event.MemberActionLeave].Partial()
	}
	if features.Reaction.Partial() {
		response.Reactions = &chatReactions{Allowed: append([]string{}, features.AllowedReactions...)}
	}
	// Delete for me is no connector's: each reports DeleteForMe false, and
	// whatsmeow has no builder for the app-state change, so it is never offered.
	response.Star = whatsapp && facts.appState
	response.MessageInfo = features.ReadReceipts
	return response
}

// appStateReady reads whether the WhatsApp account has a key to write app
// state with. A login that is not WhatsApp's, or has no client yet, has none.
func appStateReady(ctx context.Context, login *bridgev2.UserLogin) bool {
	client, ok := login.Client.(*wa.WhatsAppClient)
	if !ok || client.Client == nil || client.Client.Store == nil || client.Client.Store.AppStateKeys == nil {
		return false
	}
	key, err := client.Client.Store.AppStateKeys.GetLatestAppStateSyncKeyID(ctx)
	return err == nil && key != nil
}

// loadChat reads what an answer about one chat needs: its login, portal and
// room features. A chat or account the phone does not hold answers `held`
// false, as the send capability answers "cannot send", rather than failing.
func (runtime *Runtime) loadChat(ctx context.Context, connectionID, generation string, chat chatRef) (login *bridgev2.UserLogin, features *event.RoomFeatures, held bool, err error) {
	runtime.mu.Lock()
	err = runtime.sendScope(ctx, connectionID, generation, chat)
	runtime.mu.Unlock()
	if err != nil {
		return nil, nil, false, err
	}
	login = runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(chat.AccountID))
	if login == nil || login.Client == nil {
		return nil, nil, false, nil
	}
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	portal, err := runtime.plainSendPortal(ctx, key)
	if errors.Is(err, errSendRefused) {
		return nil, nil, false, nil
	}
	if err != nil {
		return nil, nil, false, err
	}
	return login, login.Client.GetCapabilities(ctx, &bridgev2.Portal{Bridge: runtime.bridge, Portal: portal}), true, nil
}

// nativeReadChatFeatures answers what one chat's source takes of the person:
// the group's description, timer, encryption, permissions, invite link and
// leave, the reactions it takes, and what it takes of the account's own
// messages and receipts. It never connects the source.
func (runtime *Runtime) nativeReadChatFeatures(request readChatFeaturesRequest) (readChatFeaturesResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	ctx, cancel := context.WithTimeout(context.Background(), sendTimeout)
	defer cancel()
	login, features, held, err := runtime.loadChat(ctx, request.ConnectionID, request.Generation, chat)
	if err != nil || !held {
		return readChatFeaturesResponse{}, err
	}
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readChatFeaturesResponse{}, err
	}
	settings, err := readmodel.ReadRoomSettings(ctx, readers, runtime.network, chat.ConversationID, chat.AccountID)
	if err != nil {
		return readChatFeaturesResponse{}, readFailure(err)
	}
	return chatFeaturesOf(runtime.network, features, settings, chatFacts{appState: appStateReady(ctx, login)}), nil
}
