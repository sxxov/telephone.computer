package mobile

import (
	"context"
	"strconv"
	"time"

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

// nativeReadMessageInfo reads who has read and who was delivered one message
// of the account's own, from the receipts the sources reported.
func (runtime *Runtime) nativeReadMessageInfo(request readMessageInfoRequest) (readMessageInfoResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readMessageInfoResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	info, err := readmodel.ReadMessageInfo(ctx, readers, readmodel.MessageInfoQuery{
		Network: runtime.network, ChatKey: request.ChatKey, MessageID: request.MessageID, Limit: nativePageMax})
	if err != nil {
		return readMessageInfoResponse{}, readFailure(err)
	}
	empty := messageReceipts{People: []messageReceipt{}}
	response := readMessageInfoResponse{Kind: "unavailable", Read: empty, Delivered: empty}
	if !info.Found {
		return response, nil
	}
	sentAt := info.SentAt.UTC().Format(time.RFC3339Nano)
	response.Kind, response.Mine, response.SentAt = "found", info.Mine, &sentAt
	response.Read, response.Delivered = nativeReceipts(info.Read), nativeReceipts(info.Delivered)
	return response, nil
}

func nativeReceipts(found readmodel.Receipts) messageReceipts {
	people := make([]messageReceipt, 0, len(found.People))
	for _, person := range found.People {
		people = append(people, messageReceipt{UserID: person.UserID, At: person.At.Format(time.RFC3339Nano)})
	}
	return messageReceipts{Total: found.Total, People: people}
}

// nativeReadStars says which of the named messages of a chat are starred.
func (runtime *Runtime) nativeReadStars(request readStarsRequest) (readStarsResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readStarsResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	starred, _, err := readmodel.ReadStars(ctx, readers, runtime.network, request.ChatKey, request.MessageIds)
	if err != nil {
		return readStarsResponse{}, readFailure(err)
	}
	if starred == nil {
		starred = []string{}
	}
	return readStarsResponse{Starred: starred}, nil
}

// nativeReadStarred pages a chat's starred messages with how many there are.
func (runtime *Runtime) nativeReadStarred(request readStarredRequest) (readStarredResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readStarredResponse{}, err
	}
	query := readmodel.StarredQuery{Network: runtime.network, ChatKey: request.ChatKey, Limit: int(request.Limit)}
	if request.BeforeSeq != nil {
		if query.Before, err = strconv.ParseInt(*request.BeforeSeq, 10, 64); err != nil {
			return readStarredResponse{}, errNativeRequest
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	page, err := readmodel.ReadStarred(ctx, readers, query)
	if err != nil {
		return readStarredResponse{}, readFailure(err)
	}
	response := readStarredResponse{Count: page.Count, Events: make([]timelineEvent, 0, len(page.Events))}
	var budget pageBudget
	for _, found := range page.Events {
		item := nativeEvent(found)
		fits, err := budget.admit(item)
		if err != nil {
			return readStarredResponse{}, err
		}
		if !fits {
			break
		}
		response.Events = append(response.Events, item)
	}
	if count := len(response.Events); count > 0 && (page.More || count < len(page.Events)) {
		response.NextBeforeSeq = &response.Events[count-1].Sequence
	}
	return response, nil
}
