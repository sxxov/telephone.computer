package mobile

import (
	"context"
	"time"

	"telephone.computer/connector-runtime/readmodel"
)

// Reads the final UI shows beyond the lists (M13): messages by id, the muted
// chat count and a linked account's own names.

func (runtime *Runtime) nativeReadMessages(request readMessagesRequest) (readMessagesResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readMessagesResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	found, err := readmodel.ReadMessages(ctx, readers, readmodel.MessagesQuery{
		Network: runtime.network, ChatKey: request.ChatKey, MessageIDs: request.MessageIds})
	if err != nil {
		return readMessagesResponse{}, readFailure(err)
	}
	response := readMessagesResponse{Events: make([]timelineEvent, 0, len(found.Events))}
	var budget pageBudget
	for _, event := range found.Events {
		item := nativeEvent(event)
		fits, err := budget.admit(item)
		if err != nil {
			return readMessagesResponse{}, err
		}
		if !fits {
			break
		}
		response.Events = append(response.Events, item)
	}
	return response, nil
}

func (runtime *Runtime) nativeCountMutedChats(request countMutedChatsRequest) (countMutedChatsResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return countMutedChatsResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	muted, err := readmodel.CountMutedChats(ctx, readers, runtime.network, time.Now())
	if err != nil {
		return countMutedChatsResponse{}, readFailure(err)
	}
	return countMutedChatsResponse{Muted: muted}, nil
}

func (runtime *Runtime) nativeReadAccountProfile(request readAccountProfileRequest) (readAccountProfileResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readAccountProfileResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	profile, err := readmodel.ReadAccountProfile(ctx, readers, runtime.network, request.AccountID)
	if err != nil {
		return readAccountProfileResponse{}, readFailure(err)
	}
	return readAccountProfileResponse{Phone: profile.Phone, Handle: profile.Handle, Name: profile.Name}, nil
}
