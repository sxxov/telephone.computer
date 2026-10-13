package mobile

import (
	"context"
	"strconv"

	"telephone.computer/connector-runtime/readmodel"
)

// searchScanMax bounds the index entries one search call reads: four pages.
// Only a long Chinese query whose pairs often match without its exact text
// can reach it, and it then returns what it found with a cursor.
const searchScanMax = 4 * nativeSearchPageMax

func (runtime *Runtime) nativeSearchMessages(request searchMessagesRequest) (searchMessagesResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return searchMessagesResponse{}, err
	}
	query := readmodel.SearchQuery{Network: runtime.network, Text: request.Query, Limit: nativeSearchPageMax, ScanMax: searchScanMax}
	if request.ChatKey != nil {
		query.ChatKey = *request.ChatKey
	}
	if request.Cursor != nil {
		if !recentEventCursor.MatchString(*request.Cursor) {
			return searchMessagesResponse{}, errNativeRequest
		}
		if query.Before, err = strconv.ParseInt(*request.Cursor, 10, 64); err != nil {
			return searchMessagesResponse{}, errNativeRequest
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	page, err := readmodel.SearchMessages(ctx, readers, query)
	if err != nil {
		return searchMessagesResponse{}, readFailure(err)
	}
	response := searchMessagesResponse{Matches: make([]searchMatch, 0, len(page.Matches)), Indexing: page.Indexing}
	var budget pageBudget
	for _, found := range page.Matches {
		item := searchMatch{ChatKey: found.ChatKey, AccountID: found.AccountID, ConversationID: found.ConversationID,
			Title: found.Title, Event: nativeEvent(found.Event)}
		fits, err := budget.admit(item)
		if err != nil {
			return searchMessagesResponse{}, err
		}
		if !fits {
			break
		}
		response.Matches = append(response.Matches, item)
	}
	next := page.Next
	if count := len(response.Matches); count < len(page.Matches) {
		next = page.Matches[count-1].Cursor
	}
	if next != 0 {
		cursor := strconv.FormatInt(next, 10)
		response.NextCursor = &cursor
	}
	return response, nil
}
