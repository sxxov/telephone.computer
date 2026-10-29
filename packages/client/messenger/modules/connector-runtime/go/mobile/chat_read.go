package mobile

import (
	"context"

	"telephone.computer/connector-runtime/readmodel"
)

// nativeMarkChatRead marks a chat read on this phone: the position the chats
// list counts unread messages from moves to the chat's newest message (C150).
// It touches no source and takes no turn at the send gate: the phone's own
// reading is not the source's to approve.
func (runtime *Runtime) nativeMarkChatRead(request markChatReadRequest) (markChatReadResponse, error) {
	if _, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation); err != nil {
		return markChatReadResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	if _, err := runtime.store.MarkChatRead(ctx, runtime.network, request.ChatKey); err != nil {
		return markChatReadResponse{}, err
	}
	return markChatReadResponse{Outcome: "done"}, nil
}
