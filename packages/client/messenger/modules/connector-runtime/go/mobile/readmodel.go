package mobile

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"telephone.computer/connector-runtime/readmodel"
)

// readerFor checks a request's connection handle and returns the read pool.
// Reads never take runtime.mu: the handle fields are fixed when Open returns,
// and Close flips readsClosed before it releases the pool.
func (runtime *Runtime) readerFor(network, connectionID, generation string) (*sql.DB, error) {
	if runtime.readsClosed.Load() || runtime.readers == nil || network != runtime.network ||
		connectionID != runtime.connectionID || generation != runtime.generation {
		return nil, errors.New("stale or foreign local connector handle")
	}
	return runtime.readers, nil
}

// pageBudget keeps one encoded page within maxPageBytes while always
// admitting the first item.
type pageBudget struct {
	used, items int
}

func (budget *pageBudget) admit(item any) (bool, error) {
	encoded, err := json.Marshal(item)
	if err != nil {
		return false, fmt.Errorf("measure native page item: %w", err)
	}
	if budget.items > 0 && budget.used+len(encoded)+1 > maxPageBytes {
		return false, nil
	}
	budget.used += len(encoded) + 1
	budget.items++
	return true, nil
}

func nativeEvent(event readmodel.Event) timelineEvent {
	item := timelineEvent{
		Sequence: strconv.FormatInt(event.Sequence, 10), MessageID: event.MessageID, PartID: event.PartID,
		SenderID: event.SenderID, FromMe: event.FromMe, Status: nullableStatus(event.Status), SentAt: event.SentAt,
		Text: event.Text, Edited: event.Edited,
		Removed: event.Removed, Media: event.Media, MediaKind: event.MediaKind,
		MediaName: event.MediaName, MediaSize: event.MediaSize, MediaDurationMs: event.MediaDurationMs,
	}
	if event.ReplyTo != nil {
		item.ReplyTo = &replyReference{MessageID: event.ReplyTo.MessageID, PartID: event.ReplyTo.PartID}
	}
	return item
}

// nullableStatus is a message's receipts status, nil for a message with none.
func nullableStatus(status string) *string {
	if status == "" {
		return nil
	}
	return &status
}

func readFailure(err error) error {
	if errors.Is(err, readmodel.ErrInvalidQuery) {
		return errNativeRequest
	}
	return err
}

func chatKind(group bool) string {
	if group {
		return "group"
	}
	return "direct"
}

func (runtime *Runtime) nativeListChats(request listChatsRequest) (listChatsResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return listChatsResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	query := readmodel.ChatQuery{Network: runtime.network, Limit: int(request.Limit), UnreadMax: nativeUnreadCountMax, Now: time.Now()}
	if request.Cursor != nil {
		query.After = *request.Cursor
	}
	page, err := readmodel.ListChats(ctx, readers, query)
	if err != nil {
		return listChatsResponse{}, readFailure(err)
	}
	response := listChatsResponse{Chats: make([]chatSummary, 0, len(page.Chats))}
	var budget pageBudget
	for _, chat := range page.Chats {
		summary := chatSummary{
			ChatKey: chat.ChatKey, Network: runtime.network, AccountID: chat.AccountID,
			ConversationID: chat.ConversationID, Title: chat.Title, TitleNote: chat.TitleNote, Avatar: chat.Avatar,
			UnreadCount: chat.UnreadCount, Kind: chatKind(chat.Group), LastSender: chat.LastSender,
			MemberCount: chat.Members, Muted: chat.Muted,
		}
		if chat.LastEvent != nil {
			last := nativeEvent(*chat.LastEvent)
			summary.LastEvent = &last
		}
		fits, err := budget.admit(summary)
		if err != nil {
			return listChatsResponse{}, err
		}
		if !fits {
			break
		}
		response.Chats = append(response.Chats, summary)
	}
	if count := len(response.Chats); count > 0 && (page.More || count < len(page.Chats)) {
		response.NextCursor = &page.Chats[count-1].Cursor
	}
	return response, nil
}

func (runtime *Runtime) nativeReadTimeline(request readTimelineRequest) (readTimelineResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readTimelineResponse{}, err
	}
	query := readmodel.TimelineQuery{Network: runtime.network, ChatKey: request.ChatKey, Limit: int(request.Limit)}
	if request.BeforeSeq != nil {
		if query.Before, err = strconv.ParseInt(*request.BeforeSeq, 10, 64); err != nil {
			return readTimelineResponse{}, errNativeRequest
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	page, err := readmodel.ReadTimeline(ctx, readers, query)
	if err != nil {
		return readTimelineResponse{}, readFailure(err)
	}
	response := readTimelineResponse{ChatKey: request.ChatKey, Events: make([]timelineEvent, 0, len(page.Events))}
	var budget pageBudget
	for _, event := range page.Events {
		item := nativeEvent(event)
		fits, err := budget.admit(item)
		if err != nil {
			return readTimelineResponse{}, err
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

func (runtime *Runtime) nativeGetProfiles(request getProfilesRequest) (getProfilesResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return getProfilesResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	profiles, err := readmodel.GetProfiles(ctx, readers, runtime.network, request.Refs)
	if err != nil {
		return getProfilesResponse{}, readFailure(err)
	}
	response := getProfilesResponse{Profiles: make([]profile, 0, len(profiles))}
	for _, item := range profiles {
		response.Profiles = append(response.Profiles, profile{UserID: item.UserID, Name: item.Name, BusinessName: item.BusinessName,
			PushName: item.PushName, Phone: item.Phone, Avatar: item.Avatar})
	}
	return response, nil
}

// nativeReadMedia answers how one avatar or attachment read stands, and
// starts its download from the source on the first read (media.go).
func (runtime *Runtime) nativeReadMedia(request readMediaRequest) (readMediaResponse, error) {
	if _, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation); err != nil {
		return readMediaResponse{}, err
	}
	return runtime.media.read(request.Handle), nil
}
