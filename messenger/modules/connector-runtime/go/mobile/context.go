package mobile

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
	"unicode/utf8"

	"telephone.computer/connector-runtime/localmatrix"
)

const maxLocalContextRequestBytes = 8192
const maxLocalContextResultBytes = 65536

var errLocalContextRequest = errors.New("invalid local context request")
var errLocalContextTimeZone = errors.New("local context timezone unavailable")
var errLocalContextDateChanged = errors.New("local context date interval changed")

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
type localContextOffsetRequest struct {
	localContextScope
	Kind           string    `json:"kind"`
	Anchor         sourceRef `json:"anchor"`
	Offset         int       `json:"offset"`
	Limit          int       `json:"limit"`
	CursorSequence *string   `json:"cursorSequence"`
}
type localContextTimeCursor struct {
	SourceTimeOrder string `json:"sourceTimeOrder"`
	Sequence        string `json:"sequence"`
	FromInclusive   string `json:"fromInclusive"`
	ToExclusive     string `json:"toExclusive"`
}
type localContextDateCursor struct {
	localContextTimeCursor
	Date     string `json:"date"`
	TimeZone string `json:"timeZone"`
}
type localContextDateRequest struct {
	localContextScope
	Kind         string                  `json:"kind"`
	Date         string                  `json:"date"`
	TimeZone     string                  `json:"timeZone"`
	Limit        int                     `json:"limit"`
	Cursor       *localContextDateCursor `json:"cursor"`
	resolvedFrom time.Time
	resolvedTo   time.Time
}
type localContextDateRangeRequest struct {
	localContextScope
	Kind          string                  `json:"kind"`
	FromInclusive string                  `json:"fromInclusive"`
	ToExclusive   string                  `json:"toExclusive"`
	Limit         int                     `json:"limit"`
	Cursor        *localContextTimeCursor `json:"cursor"`
}

func (localContextIDsRequest) contextRequest()       {}
func (localContextNeighborsRequest) contextRequest() {}
func (localContextOffsetRequest) contextRequest()    {}
func (localContextDateRequest) contextRequest()      {}
func (localContextDateRangeRequest) contextRequest() {}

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
	case "local_offset":
		fields = append(fields, "anchor", "offset", "limit", "cursorSequence")
	case "local_date":
		fields = append(fields, "date", "timeZone", "limit", "cursor")
	case "local_date_range":
		fields = append(fields, "fromInclusive", "toExclusive", "limit", "cursor")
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
	if discriminator.Kind == "local_offset" {
		var input localContextOffsetRequest
		if json.Unmarshal([]byte(encoded), &input) != nil || input.Offset == 0 || input.Offset < -16 || input.Offset > 16 || input.Limit < 1 || input.Limit > 16 {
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
		return scope, input, localmatrix.ContextOffsetQuery{ContextScope: storeScope, Anchor: contextStoreSource(input.Anchor), Offset: input.Offset, Limit: input.Limit, CursorSequence: cursor}, nil
	}
	if discriminator.Kind == "local_date" || discriminator.Kind == "local_date_range" {
		if _, present := object["cursor"]; !present {
			return scope, nil, nil, errLocalContextRequest
		}
		cursorFields := []string{"sourceTimeOrder", "sequence", "fromInclusive", "toExclusive"}
		if discriminator.Kind == "local_date" {
			cursorFields = append(cursorFields, "date", "timeZone")
		}
		if string(object["cursor"]) != "null" {
			cursorObject, err := contextObject(object["cursor"], cursorFields)
			if err != nil || len(cursorObject) != len(cursorFields) {
				return scope, nil, nil, errLocalContextRequest
			}
		}
		var input localContextRequest
		var from, to time.Time
		var cursor *localContextTimeCursor
		var limit int
		if discriminator.Kind == "local_date" {
			var date localContextDateRequest
			if json.Unmarshal([]byte(encoded), &date) != nil || date.Limit < 1 || date.Limit > 16 || (date.Cursor == nil) != (scope.ThroughSequence == nil) {
				return scope, nil, nil, errLocalContextRequest
			}
			if date.Cursor != nil {
				if date.Cursor.Date != date.Date || date.Cursor.TimeZone != date.TimeZone {
					return scope, nil, nil, errLocalContextRequest
				}
				cursor = &date.Cursor.localContextTimeCursor
			}
			input = date
			limit = date.Limit
			from, to, err = resolveLocalContextDate(date.Date, date.TimeZone)
			if err != nil {
				return scope, input, nil, err
			}
			date.resolvedFrom, date.resolvedTo = from, to
			input = date
		} else {
			var dateRange localContextDateRangeRequest
			if json.Unmarshal([]byte(encoded), &dateRange) != nil || dateRange.Limit < 1 || dateRange.Limit > 16 || (dateRange.Cursor == nil) != (scope.ThroughSequence == nil) {
				return scope, nil, nil, errLocalContextRequest
			}
			from, err = parseContextInstant(dateRange.FromInclusive)
			if err != nil {
				return scope, nil, nil, err
			}
			to, err = parseContextInstant(dateRange.ToExclusive)
			if err != nil || !from.Before(to) || to.Sub(from) > 31*24*time.Hour {
				return scope, nil, nil, errLocalContextRequest
			}
			input = dateRange
			cursor = dateRange.Cursor
			limit = dateRange.Limit
		}
		query := localmatrix.ContextTimeRangeQuery{ContextScope: storeScope, FromInclusive: from, ToExclusive: to, Limit: limit}
		if cursor != nil {
			sequence, err := contextSequence(&cursor.Sequence, false)
			if err != nil || sequence == nil || !validLocalContextTimeOrder(cursor.SourceTimeOrder) || !validLocalContextTimeOrder(cursor.FromInclusive) || !validLocalContextTimeOrder(cursor.ToExclusive) ||
				cursor.SourceTimeOrder < cursor.FromInclusive || cursor.SourceTimeOrder >= cursor.ToExclusive {
				return scope, nil, nil, errLocalContextRequest
			}
			if cursor.FromInclusive != from.UTC().Format(contextTimeOrderLayout) || cursor.ToExclusive != to.UTC().Format(contextTimeOrderLayout) {
				if discriminator.Kind == "local_date" {
					return scope, input, nil, errLocalContextDateChanged
				}
				return scope, nil, nil, errLocalContextRequest
			}
			query.Cursor = &localmatrix.ContextTimeCursor{SourceTimeOrder: cursor.SourceTimeOrder, Sequence: *sequence, FromInclusive: cursor.FromInclusive, ToExclusive: cursor.ToExclusive}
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

const contextTimeOrderLayout = "2006-01-02T15:04:05.000000000Z"

var contextZonePattern = regexp.MustCompile(`^(?:UTC|\+(?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00)|-(?:(?:0[1-9]|1[0-3]):[0-5][0-9]|00:(?:0[1-9]|[1-5][0-9])|14:00)|[A-Za-z0-9._+-]+(?:/[A-Za-z0-9._+-]+)+)$`)

func parseContextInstant(value string) (time.Time, error) {
	instant, err := time.Parse(time.RFC3339Nano, value)
	if err != nil || instant.Year() < 1 || instant.Year() > 9999 || instant.UTC().Format(time.RFC3339Nano) != value {
		return time.Time{}, errLocalContextRequest
	}
	return instant, nil
}
func validLocalContextTimeOrder(value string) bool {
	if len(value) != 30 {
		return false
	}
	instant, err := time.Parse(contextTimeOrderLayout, value)
	return err == nil && instant.Year() >= 1 && instant.Year() <= 9999 && instant.UTC().Format(contextTimeOrderLayout) == value
}

func civilContextInterval(midnight time.Time, location *time.Location) (time.Time, time.Time, error) {
	next := midnight.AddDate(0, 0, 1)
	windowEnd := next.Add(48 * time.Hour)
	position := midnight.Add(-48 * time.Hour)
	var first, last time.Time
	found := false
	for count := 0; position.Before(windowEnd); count++ {
		if count >= 32 {
			return time.Time{}, time.Time{}, errLocalContextTimeZone
		}
		local := position.In(location)
		_, offset := local.Zone()
		if offset < -86400 || offset > 86400 {
			return time.Time{}, time.Time{}, errLocalContextTimeZone
		}
		_, end := local.ZoneBounds()
		if end.IsZero() || end.After(windowEnd) {
			end = windowEnd
		}
		if !end.After(position) {
			return time.Time{}, time.Time{}, errLocalContextTimeZone
		}
		start := midnight.Add(-time.Duration(offset) * time.Second)
		finish := next.Add(-time.Duration(offset) * time.Second)
		if position.After(start) {
			start = position
		}
		if end.Before(finish) {
			finish = end
		}
		if start.Before(finish) {
			if !found {
				first = start
				found = true
			} else if !start.Equal(last) {
				return time.Time{}, time.Time{}, errLocalContextTimeZone
			}
			last = finish
		}
		position = end
	}
	if !found {
		return time.Time{}, time.Time{}, errLocalContextTimeZone
	}
	return first, last, nil
}

func resolveLocalContextDate(date, zone string) (time.Time, time.Time, error) {
	midnight, err := time.Parse("2006-01-02", date)
	if err != nil || midnight.Year() < 1 || midnight.Year() > 9999 || midnight.Format("2006-01-02") != date {
		return time.Time{}, time.Time{}, errLocalContextRequest
	}
	if len(zone) > 100 || !contextZonePattern.MatchString(zone) {
		return time.Time{}, time.Time{}, errLocalContextRequest
	}
	location := time.UTC
	if strings.HasPrefix(zone, "+") || strings.HasPrefix(zone, "-") {
		hours, _ := strconv.Atoi(zone[1:3])
		minutes, _ := strconv.Atoi(zone[4:6])
		offset := (hours*60 + minutes) * 60
		if zone[0] == '-' {
			offset = -offset
		}
		location = time.FixedZone(zone, offset)
	} else if zone != "UTC" {
		location, err = time.LoadLocation(zone)
		if err != nil {
			return time.Time{}, time.Time{}, errLocalContextTimeZone
		}
	}
	start, end, err := civilContextInterval(midnight, location)
	if err != nil {
		return time.Time{}, time.Time{}, err
	}
	nextStart, _, err := civilContextInterval(midnight.AddDate(0, 0, 1), location)
	if err != nil || !end.Equal(nextStart) || start.Year() < 1 || start.Year() > 9999 || end.Year() < 1 || end.Year() > 9999 {
		return time.Time{}, time.Time{}, errLocalContextTimeZone
	}
	return start.UTC(), end.UTC(), nil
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
type localContextOffsetResult struct {
	localContextEcho
	Kind                    string    `json:"kind"`
	Status                  string    `json:"status"`
	ThroughSequence         string    `json:"throughSequence"`
	Coverage                string    `json:"coverage"`
	Anchor                  sourceRef `json:"anchor"`
	Offset                  int       `json:"offset"`
	Limit                   int       `json:"limit"`
	RequestedCursorSequence *string   `json:"requestedCursorSequence"`
	Rows                    []any     `json:"rows"`
	NextCursorSequence      *string   `json:"nextCursorSequence"`
}
type localContextOffsetFailure struct {
	localContextIDsFailure
	Anchor sourceRef `json:"anchor"`
	Offset int       `json:"offset"`
	Limit  int       `json:"limit"`
}
type localContextDateFailure struct {
	localContextIDsFailure
	Date     string `json:"date"`
	TimeZone string `json:"timeZone"`
	Limit    int    `json:"limit"`
}
type localContextDateRangeFailure struct {
	localContextIDsFailure
	FromInclusive string `json:"fromInclusive"`
	ToExclusive   string `json:"toExclusive"`
	Limit         int    `json:"limit"`
}
type localContextTimedFoundRow struct {
	localContextFoundRow
	SourceTimeOrder string `json:"sourceTimeOrder"`
}
type localContextTimeResult struct {
	localContextEcho
	Kind            string                      `json:"kind"`
	Status          string                      `json:"status"`
	ThroughSequence string                      `json:"throughSequence"`
	Coverage        string                      `json:"coverage"`
	Date            *string                     `json:"date,omitempty"`
	TimeZone        *string                     `json:"timeZone,omitempty"`
	FromInclusive   string                      `json:"fromInclusive"`
	ToExclusive     string                      `json:"toExclusive"`
	Limit           int                         `json:"limit"`
	RequestedCursor any                         `json:"requestedCursor"`
	Rows            []localContextTimedFoundRow `json:"rows"`
	NextCursor      any                         `json:"nextCursor"`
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
	switch request := input.(type) {
	case localContextNeighborsRequest:
		failure.Kind = "local_neighbors"
		return localContextNeighborsFailure{failure, request.Anchor, request.Direction}
	case localContextOffsetRequest:
		failure.Kind = "local_offset"
		return localContextOffsetFailure{failure, request.Anchor, request.Offset, request.Limit}
	case localContextDateRequest:
		failure.Kind = "local_date"
		return localContextDateFailure{failure, request.Date, request.TimeZone, request.Limit}
	case localContextDateRangeRequest:
		failure.Kind = "local_date_range"
		return localContextDateRangeFailure{failure, request.FromInclusive, request.ToExclusive, request.Limit}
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
		if request, ok := input.(localContextOffsetRequest); ok {
			page := localContextOffsetResult{localContextEcho: echo, Kind: "local_offset", Status: "ok", ThroughSequence: strconv.FormatInt(saved.ThroughSequence, 10), Coverage: "local_partial", Anchor: request.Anchor, Offset: request.Offset, Limit: request.Limit, RequestedCursorSequence: request.CursorSequence, Rows: make([]any, 0, len(saved.Rows))}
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
			break
		}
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
	case localmatrix.ContextTimeRangeResult:
		page := localContextTimeResult{localContextEcho: echo, Status: "ok", ThroughSequence: strconv.FormatInt(saved.ThroughSequence, 10), Coverage: "local_partial", Rows: make([]localContextTimedFoundRow, 0, len(saved.Rows))}
		switch request := input.(type) {
		case localContextDateRequest:
			page.Kind = "local_date"
			page.Date = &request.Date
			page.TimeZone = &request.TimeZone
			page.Limit = request.Limit
			page.FromInclusive = request.resolvedFrom.Format(contextTimeOrderLayout)
			page.ToExclusive = request.resolvedTo.Format(contextTimeOrderLayout)
			page.RequestedCursor = request.Cursor
		case localContextDateRangeRequest:
			page.Kind = "local_date_range"
			page.FromInclusive = request.FromInclusive
			page.ToExclusive = request.ToExclusive
			page.Limit = request.Limit
			page.RequestedCursor = request.Cursor
		default:
			return "", localmatrix.ErrLocalContext
		}
		for index, row := range saved.Rows {
			found, ok := projectContextRow(scope.Chat, row).(localContextFoundRow)
			if !ok || row.SourceTimeOrder == "" {
				return "", localmatrix.ErrLocalContext
			}
			candidate := page
			candidate.Rows = append(page.Rows, localContextTimedFoundRow{found, row.SourceTimeOrder})
			candidate.NextCursor = nil
			if index+1 < len(saved.Rows) || saved.NextCursor != nil {
				from, to := page.FromInclusive, page.ToExclusive
				if page.Kind == "local_date_range" {
					lower, _ := parseContextInstant(from)
					upper, _ := parseContextInstant(to)
					from = lower.Format(contextTimeOrderLayout)
					to = upper.Format(contextTimeOrderLayout)
				}
				cursor := localContextTimeCursor{row.SourceTimeOrder, strconv.FormatInt(row.Message.Sequence, 10), from, to}
				if request, ok := input.(localContextDateRequest); ok {
					candidate.NextCursor = localContextDateCursor{cursor, request.Date, request.TimeZone}
				} else {
					candidate.NextCursor = cursor
				}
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
	if err != nil && !errors.Is(err, errLocalContextTimeZone) && !errors.Is(err, errLocalContextDateChanged) {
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
	} else if errors.Is(err, errLocalContextTimeZone) {
		result = localmatrix.ContextFailureResult{Status: "timezone_unavailable"}
	} else if errors.Is(err, errLocalContextDateChanged) {
		result = localmatrix.ContextFailureResult{Status: "changed"}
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
