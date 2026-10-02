package mobile

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"telephone.computer/connector-runtime/localmatrix"
)

const maxLocalContextRequestBytes = 8192
const maxLocalContextResultBytes = 65536

var errLocalContextRequest = errors.New("invalid local context request")

type localContextScope struct {
	Version         int     `json:"version"`
	ConnectionID    string  `json:"connectionId"`
	Generation      string  `json:"generation"`
	AccountID       string  `json:"accountId"`
	Chat            chatRef `json:"chat"`
	ThroughSequence *string `json:"throughSequence"`
}
type localContextRequest interface{ contextRequest() }
type localContextIDsRequest struct {
	localContextScope
	Kind    string      `json:"kind"`
	Sources []sourceRef `json:"sources"`
}
type localContextNeighborsRequest struct {
	localContextScope
	Kind           string    `json:"kind"`
	Anchor         sourceRef `json:"anchor"`
	Direction      string    `json:"direction"`
	Limit          int       `json:"limit"`
	CursorSequence *string   `json:"cursorSequence"`
}

func (localContextIDsRequest) contextRequest()       {}
func (localContextNeighborsRequest) contextRequest() {}

func contextObject(raw []byte, fields []string) (map[string]json.RawMessage, error) {
	var object map[string]json.RawMessage
	if json.Unmarshal(raw, &object) != nil || object == nil {
		return nil, errLocalContextRequest
	}
	for key := range object {
		allowed := false
		for _, field := range fields {
			if key == field {
				allowed = true
				break
			}
		}
		if !allowed {
			return nil, errLocalContextRequest
		}
	}
	return object, nil
}
func localContextID(value string, empty bool) bool {
	return (empty || value != "") && len(value) <= 256 && utf8.ValidString(value) && !strings.ContainsRune(value, '\x00')
}
func decodeContextSource(raw []byte) (sourceRef, error) {
	var source sourceRef
	object, err := contextObject(raw, []string{"chat", "messageId", "partId", "revisionId"})
	if err != nil {
		return source, err
	}
	if _, err = contextObject(object["chat"], []string{"network", "accountId", "conversationId"}); err != nil {
		return source, err
	}
	for _, field := range []string{"partId", "revisionId"} {
		if value, present := object[field]; present && string(value) == "null" {
			return source, errLocalContextRequest
		}
	}
	if json.Unmarshal(raw, &source) != nil || !localContextID(source.MessageID, false) || !validContextChat(source.Chat) ||
		(source.PartID != nil && !localContextID(*source.PartID, true)) {
		return source, errLocalContextRequest
	}
	if value, present := object["revisionId"]; present && (json.Unmarshal(value, &source.RevisionID) != nil || !localContextID(source.RevisionID, false)) {
		return source, errLocalContextRequest
	}
	return source, nil
}
func validContextChat(chat chatRef) bool {
	return (chat.Network == "whatsapp" || chat.Network == "instagram" || chat.Network == "facebook_messenger") &&
		localContextID(chat.AccountID, false) && localContextID(chat.ConversationID, false)
}
func contextSequence(value *string, zero bool) (*int64, error) {
	if value == nil {
		return nil, nil
	}
	if *value == "0" && zero {
		parsed := int64(0)
		return &parsed, nil
	}
	if !recentEventCursor.MatchString(*value) {
		return nil, errLocalContextRequest
	}
	parsed, err := strconv.ParseInt(*value, 10, 64)
	if err != nil || parsed <= 0 {
		return nil, errLocalContextRequest
	}
	return &parsed, nil
}
func decodeLocalContextQuery(encoded string) (localContextScope, localContextRequest, localmatrix.ContextQuery, error) {
	var scope localContextScope
	if len(encoded) > maxLocalContextRequestBytes || !utf8.ValidString(encoded) {
		return scope, nil, nil, errLocalContextRequest
	}
	var discriminator struct {
		Kind string `json:"kind"`
	}
	if json.Unmarshal([]byte(encoded), &discriminator) != nil {
		return scope, nil, nil, errLocalContextRequest
	}
	fields := []string{"version", "connectionId", "generation", "accountId", "chat", "throughSequence", "kind"}
	switch discriminator.Kind {
	case "ids":
		fields = append(fields, "sources")
	case "local_neighbors":
		fields = append(fields, "anchor", "direction", "limit", "cursorSequence")
	default:
		return scope, nil, nil, errLocalContextRequest
	}
	object, err := contextObject([]byte(encoded), fields)
	if err != nil {
		return scope, nil, nil, err
	}
	if _, present := object["throughSequence"]; !present {
		return scope, nil, nil, errLocalContextRequest
	}
	if _, err = contextObject(object["chat"], []string{"network", "accountId", "conversationId"}); err != nil {
		return scope, nil, nil, err
	}
	// Decode only common fields into the common scope; variants decode their own fields below.
	if json.Unmarshal([]byte(encoded), &scope) != nil || scope.Version != 1 || !validContextChat(scope.Chat) || !localContextID(scope.AccountID, false) {
		return scope, nil, nil, errLocalContextRequest
	}
	for _, value := range []string{scope.ConnectionID, scope.Generation} {
		if len(value) != 48 || value != strings.ToLower(value) {
			return scope, nil, nil, errLocalContextRequest
		}
		if _, err := hex.DecodeString(value); err != nil {
			return scope, nil, nil, errLocalContextRequest
		}
	}
	through, err := contextSequence(scope.ThroughSequence, true)
	if err != nil {
		return scope, nil, nil, err
	}
	storeScope := localmatrix.ContextScope{Network: scope.Chat.Network, AccountID: scope.Chat.AccountID, PortalID: scope.Chat.ConversationID, ThroughSequence: through}
	if discriminator.Kind == "ids" {
		var rawSources []json.RawMessage
		if json.Unmarshal(object["sources"], &rawSources) != nil || len(rawSources) < 1 || len(rawSources) > localmatrix.MaxContextItems {
			return scope, nil, nil, errLocalContextRequest
		}
		input := localContextIDsRequest{localContextScope: scope, Kind: "ids", Sources: make([]sourceRef, 0, len(rawSources))}
		query := localmatrix.ContextIDsQuery{ContextScope: storeScope, Sources: make([]localmatrix.ContextSource, 0, len(rawSources))}
		for _, raw := range rawSources {
			source, err := decodeContextSource(raw)
			if err != nil || source.Chat != scope.Chat {
				return scope, nil, nil, errLocalContextRequest
			}
			input.Sources = append(input.Sources, source)
			query.Sources = append(query.Sources, contextStoreSource(source))
		}
		return scope, input, query, nil
	}
	var input localContextNeighborsRequest
	if json.Unmarshal([]byte(encoded), &input) != nil || input.Limit < 1 || input.Limit > localmatrix.MaxContextItems ||
		(input.Direction != "before" && input.Direction != "after") {
		return scope, nil, nil, errLocalContextRequest
	}
	if _, present := object["cursorSequence"]; !present {
		return scope, nil, nil, errLocalContextRequest
	}
	input.Anchor, err = decodeContextSource(object["anchor"])
	if err != nil || input.Anchor.Chat != scope.Chat || (input.CursorSequence == nil) != (scope.ThroughSequence == nil) {
		return scope, nil, nil, errLocalContextRequest
	}
	cursor, err := contextSequence(input.CursorSequence, false)
	if err != nil {
		return scope, nil, nil, err
	}
	return scope, input, localmatrix.ContextNeighborsQuery{ContextScope: storeScope, Anchor: contextStoreSource(input.Anchor), Direction: input.Direction, Limit: input.Limit, CursorSequence: cursor}, nil
}
func contextStoreSource(source sourceRef) localmatrix.ContextSource {
	result := localmatrix.ContextSource{MessageID: source.MessageID, PartID: source.PartID}
	if source.RevisionID != "" {
		revision := source.RevisionID
		result.RevisionID = &revision
	}
	return result
}

type localContextEcho struct {
	Version                  int     `json:"version"`
	ConnectionID             string  `json:"connectionId"`
	Generation               string  `json:"generation"`
	AccountID                string  `json:"accountId"`
	Chat                     chatRef `json:"chat"`
	RequestedThroughSequence *string `json:"requestedThroughSequence"`
}
type localContextFoundRow struct {
	Status            string     `json:"status"`
	RowKind           string     `json:"rowKind"`
	Sequence          string     `json:"sequence"`
	Source            sourceRef  `json:"source"`
	EventSourceTime   string     `json:"eventSourceTime"`
	ObservedAt        *string    `json:"observedAt"`
	OriginalMessageAt *string    `json:"originalMessageAt"`
	Text              string     `json:"text"`
	MediaPresent      bool       `json:"mediaPresent"`
	ReplyTo           *sourceRef `json:"replyTo"`
}
type localContextDeletedRow struct {
	Status     string    `json:"status"`
	RowKind    string    `json:"rowKind"`
	Sequence   string    `json:"sequence"`
	Source     sourceRef `json:"source"`
	ObservedAt *string   `json:"observedAt"`
}
type localContextStatusItem struct {
	Requested sourceRef `json:"requested"`
	Status    string    `json:"status"`
}
type localContextRowItem struct {
	Requested sourceRef `json:"requested"`
	Status    string    `json:"status"`
	Row       any       `json:"row"`
}
type localContextIDsResult struct {
	localContextEcho
	Kind            string `json:"kind"`
	Status          string `json:"status"`
	ThroughSequence string `json:"throughSequence"`
	Coverage        string `json:"coverage"`
	Items           []any  `json:"items"`
}
type localContextNeighborsResult struct {
	localContextEcho
	Kind               string    `json:"kind"`
	Status             string    `json:"status"`
	ThroughSequence    string    `json:"throughSequence"`
	Coverage           string    `json:"coverage"`
	Anchor             sourceRef `json:"anchor"`
	Direction          string    `json:"direction"`
	Rows               []any     `json:"rows"`
	NextCursorSequence *string   `json:"nextCursorSequence"`
}
type localContextIDsFailure struct {
	localContextEcho
	Kind            string  `json:"kind"`
	Status          string  `json:"status"`
	ThroughSequence *string `json:"throughSequence"`
}
type localContextNeighborsFailure struct {
	localContextIDsFailure
	Anchor    sourceRef `json:"anchor"`
	Direction string    `json:"direction"`
}

func projectContextRow(chat chatRef, row localmatrix.ContextRow) any {
	message := row.Message
	source := sourceRef{Chat: chat, MessageID: message.MessageID}
	if row.RowKind == "event" {
		part := message.PartID
		source.PartID = &part
		if message.RevisionID != "" && message.RevisionID != "0" {
			source.RevisionID = message.RevisionID
		}
	}
	var observed, original *string
	if message.ObservedAt != nil {
		value := message.ObservedAt.UTC().Format(time.RFC3339Nano)
		observed = &value
	}
	if message.Removed {
		return localContextDeletedRow{"deleted", row.RowKind, strconv.FormatInt(message.Sequence, 10), source, observed}
	}
	if message.OriginalMessageAt != nil {
		value := message.OriginalMessageAt.UTC().Format(time.RFC3339Nano)
		original = &value
	}
	var reply *sourceRef
	if message.ReplyToID != "" {
		reply = &sourceRef{Chat: chat, MessageID: message.ReplyToID, PartID: message.ReplyToPartID}
	}
	return localContextFoundRow{"found", "event", strconv.FormatInt(message.Sequence, 10), source, message.SourceTime.UTC().Format(time.RFC3339Nano), observed, original, message.Text, row.MediaPresent, reply}
}
func contextFailure(scope localContextScope, input localContextRequest, status string) any {
	failure := localContextIDsFailure{localContextEcho{1, scope.ConnectionID, scope.Generation, scope.AccountID, scope.Chat, scope.ThroughSequence}, "ids", status, nil}
	if neighbor, ok := input.(localContextNeighborsRequest); ok {
		failure.Kind = "local_neighbors"
		return localContextNeighborsFailure{failure, neighbor.Anchor, neighbor.Direction}
	}
	return failure
}
func encodeLocalContext(scope localContextScope, input localContextRequest, result localmatrix.ContextResult) (string, error) {
	echo := localContextEcho{1, scope.ConnectionID, scope.Generation, scope.AccountID, scope.Chat, scope.ThroughSequence}
	var output any
	switch saved := result.(type) {
	case localmatrix.ContextFailureResult:
		output = contextFailure(scope, input, saved.Status)
	case localmatrix.ContextIDsResult:
		request, ok := input.(localContextIDsRequest)
		if !ok || len(saved.Items) != len(request.Sources) {
			return "", errLocalContextRequest
		}
		items := make([]any, 0, len(saved.Items))
		for index, item := range saved.Items {
			if item.Row == nil {
				items = append(items, localContextStatusItem{request.Sources[index], item.Status})
			} else {
				items = append(items, localContextRowItem{request.Sources[index], item.Status, projectContextRow(scope.Chat, *item.Row)})
			}
		}
		output = localContextIDsResult{echo, "ids", "ok", strconv.FormatInt(saved.ThroughSequence, 10), "local_partial", items}
	case localmatrix.ContextNeighborsResult:
		request, ok := input.(localContextNeighborsRequest)
		if !ok {
			return "", errLocalContextRequest
		}
		page := localContextNeighborsResult{localContextEcho: echo, Kind: "local_neighbors", Status: "ok", ThroughSequence: strconv.FormatInt(saved.ThroughSequence, 10), Coverage: "local_partial", Anchor: request.Anchor, Direction: request.Direction, Rows: make([]any, 0, len(saved.Rows))}
		for index, row := range saved.Rows {
			candidate := page
			candidate.Rows = append(page.Rows, projectContextRow(scope.Chat, row))
			candidate.NextCursorSequence = nil
			if index+1 < len(saved.Rows) || saved.NextCursorSequence != nil {
				value := strconv.FormatInt(row.Message.Sequence, 10)
				candidate.NextCursorSequence = &value
			}
			encoded, err := json.Marshal(candidate)
			if err != nil {
				return "", localmatrix.ErrLocalContext
			}
			if len(encoded) > maxLocalContextResultBytes {
				if len(page.Rows) == 0 {
					output = contextFailure(scope, input, "budget_exceeded")
				} else {
					output = page
				}
				break
			}
			page = candidate
			output = page
		}
		if output == nil {
			output = page
		}
	default:
		return "", localmatrix.ErrLocalContext
	}
	encoded, err := json.Marshal(output)
	if err != nil {
		return "", localmatrix.ErrLocalContext
	}
	if len(encoded) > maxLocalContextResultBytes {
		encoded, err = json.Marshal(contextFailure(scope, input, "budget_exceeded"))
		if err != nil || len(encoded) > maxLocalContextResultBytes {
			return "", localmatrix.ErrLocalContext
		}
	}
	return string(encoded), nil
}

func (runtime *Runtime) ReadLocalContext(connectionID, generation, accountID, encodedQuery string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	scope, input, query, err := decodeLocalContextQuery(encodedQuery)
	if err != nil {
		return "", err
	}
	if scope.ConnectionID != connectionID || scope.Generation != generation || scope.AccountID != accountID {
		return "", errLocalContextRequest
	}
	runtime.mu.Lock()
	defer runtime.mu.Unlock()
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if runtime.closed || runtime.connectionID != connectionID || runtime.generation != generation {
		return "", errors.New("stale or foreign local connector handle")
	}
	if runtime.requireLinkedAccount(ctx, accountID) != nil {
		return "", errors.New("local context account unavailable")
	}
	var result localmatrix.ContextResult
	if scope.Chat.Network != runtime.network || scope.Chat.AccountID != accountID {
		result = localmatrix.ContextFailureResult{Status: "scope_mismatch"}
	} else {
		result, err = runtime.store.ReadLocalContext(ctx, query)
		if err != nil {
			return "", localmatrix.ErrLocalContext
		}
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	encoded, err := encodeLocalContext(scope, input, result)
	if err != nil {
		return "", err
	}
	if ctx.Err() != nil || runtime.closed || runtime.connectionID != connectionID || runtime.generation != generation || runtime.requireLinkedAccount(ctx, accountID) != nil {
		return "", errors.New("local context changed or expired")
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	return encoded, nil
}
