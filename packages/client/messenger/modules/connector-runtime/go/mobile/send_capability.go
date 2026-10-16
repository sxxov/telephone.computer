package mobile

import (
	"context"
	"errors"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
)

// What a chat takes from the app (M15). The composer, Reply and the reply
// sheet follow this read instead of a rule per network: it is the same room
// features the send path checks before it saves anything, so what the app
// offers is what a send accepts.

// takesFile reports whether a kind's room features accept any media type.
func takesFile(file *event.FileFeatures) bool {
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

// capabilityOf reads the room features a connector reports for a chat; no
// features, no sending.
func capabilityOf(features *event.RoomFeatures) readSendCapabilityResponse {
	response := readSendCapabilityResponse{AttachmentKinds: []string{}}
	if features == nil {
		return response
	}
	response.CanSend = true
	response.CanReply = features.Reply.Partial()
	for _, kind := range []string{"image", "video", "audio", "file"} {
		if takesFile(features.File[attachmentMsgType[kind]]) {
			response.AttachmentKinds = append(response.AttachmentKinds, kind)
		}
	}
	if features.LocationMessage.Partial() {
		response.AttachmentKinds = append(response.AttachmentKinds, "location")
	}
	return response
}

// sendablePortal loads a chat's portal for a read of what it takes. A real
// WhatsApp chat must be one the app sends to (whatsAppSendPortal); the
// scripted source of end-to-end builds has no such rule.
func (runtime *Runtime) sendablePortal(ctx context.Context, key networkid.PortalKey) (*database.Portal, error) {
	if metaNetwork(runtime.network) || runtime.whatsAppSource == nil {
		return runtime.plainSendPortal(ctx, key)
	}
	_, portal, err := runtime.whatsAppSendPortal(ctx, key)
	return portal, err
}

// nativeReadSendCapability answers what one chat takes from the app: whether
// it can be sent to, replied in, and which kinds of attachment it accepts. It
// reads the account's login and the connector's room features, never connects
// the source, and answers "cannot send" for a chat or account it does not
// hold rather than failing.
func (runtime *Runtime) nativeReadSendCapability(request readSendCapabilityRequest) (readSendCapabilityResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	ctx, cancel := context.WithTimeout(context.Background(), sendTimeout)
	defer cancel()
	runtime.mu.Lock()
	err := runtime.sendScope(ctx, request.ConnectionID, request.Generation, chat)
	runtime.mu.Unlock()
	if err != nil {
		return readSendCapabilityResponse{}, err
	}
	none := readSendCapabilityResponse{AttachmentKinds: []string{}}
	login := runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(chat.AccountID))
	if login == nil || login.Client == nil {
		return none, nil
	}
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	portal, err := runtime.sendablePortal(ctx, key)
	if errors.Is(err, errSendRefused) {
		return none, nil
	}
	if err != nil {
		return readSendCapabilityResponse{}, err
	}
	return capabilityOf(login.Client.GetCapabilities(ctx, &bridgev2.Portal{Bridge: runtime.bridge, Portal: portal})), nil
}
