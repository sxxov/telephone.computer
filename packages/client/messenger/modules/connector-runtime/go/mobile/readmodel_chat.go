package mobile

import (
	"context"
	"strconv"

	"telephone.computer/connector-runtime/readmodel"
)

// Reads of a chat's gallery and members (M14), from the local read model.

func (runtime *Runtime) nativeReadGallery(request readGalleryRequest) (readGalleryResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readGalleryResponse{}, err
	}
	query := readmodel.GalleryQuery{Network: runtime.network, ChatKey: request.ChatKey, Tab: request.Tab,
		Limit: int(request.Limit), LinksPerMessage: nativeGalleryLinksPerMessage}
	if request.BeforeSeq != nil {
		if query.Before, err = strconv.ParseInt(*request.BeforeSeq, 10, 64); err != nil {
			return readGalleryResponse{}, errNativeRequest
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	page, err := readmodel.ReadGallery(ctx, readers, query)
	if err != nil {
		return readGalleryResponse{}, readFailure(err)
	}
	response := readGalleryResponse{Items: make([]galleryItem, 0, len(page.Items)),
		Counts: galleryCounts{Media: page.Media, Links: page.Links, Docs: page.Docs}}
	var budget pageBudget
	for _, found := range page.Items {
		item := galleryItem{Event: nativeEvent(found.Event), Links: found.Links}
		fits, err := budget.admit(item)
		if err != nil {
			return readGalleryResponse{}, err
		}
		if !fits {
			break
		}
		response.Items = append(response.Items, item)
	}
	if count := len(response.Items); count > 0 && (page.More || count < len(page.Items)) {
		response.NextBeforeSeq = &response.Items[count-1].Event.Sequence
	}
	return response, nil
}

func (runtime *Runtime) nativeReadMembers(request readMembersRequest) (readMembersResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readMembersResponse{}, err
	}
	query := readmodel.MembersQuery{Network: runtime.network, ChatKey: request.ChatKey, Limit: int(request.Limit)}
	if request.After != nil {
		query.After = int(*request.After)
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	page, err := readmodel.ReadMembers(ctx, readers, query)
	if err != nil {
		return readMembersResponse{}, readFailure(err)
	}
	response := readMembersResponse{Members: make([]groupMember, 0, len(page.Members)), Total: int64(page.Total)}
	for _, member := range page.Members {
		response.Members = append(response.Members, groupMember{UserID: member.UserID, Self: member.Self, Admin: member.Admin})
	}
	if page.More {
		next := int64(query.After + len(page.Members))
		response.Next = &next
	}
	return response, nil
}

// nativeReadReactions reads the reactions of the named messages of one chat
// from the bridge's reaction table; a message without any is left out.
func (runtime *Runtime) nativeReadReactions(request readReactionsRequest) (readReactionsResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readReactionsResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	found, err := readmodel.ReadReactions(ctx, readers, readmodel.ReactionsQuery{
		Network: runtime.network, ChatKey: request.ChatKey, MessageIDs: request.MessageIds})
	if err != nil {
		return readReactionsResponse{}, readFailure(err)
	}
	response := readReactionsResponse{Messages: make([]messageReactions, 0, len(found.Messages))}
	for _, message := range found.Messages {
		item := messageReactions{MessageID: message.MessageID, Reactions: make([]reactionCount, 0, len(message.Reactions))}
		for _, reaction := range message.Reactions {
			item.Reactions = append(item.Reactions, reactionCount{Emoji: reaction.Emoji, Count: reaction.Count, Mine: reaction.Mine})
		}
		response.Messages = append(response.Messages, item)
	}
	return response, nil
}
