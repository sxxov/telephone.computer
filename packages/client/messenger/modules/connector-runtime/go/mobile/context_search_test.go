package mobile

import (
	"encoding/json"
	"strconv"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func localSearchRequestJSON(term, through, cursor, bounds string) string {
	return `{"version":1,"connectionId":"` + strings.Repeat("a", 48) + `","generation":"` + strings.Repeat("b", 48) +
		`","accountId":"account","chat":{"network":"whatsapp","accountId":"account","conversationId":"conversation"},"throughSequence":` + through +
		`,"kind":"local_search","term":` + term + `,"matchVersion":"literal_utf8_v1","limit":2,` + bounds + `"cursor":` + cursor + `}`
}

func localSearchCursorJSON(term, through, order, lastSequence, sourceTime, from, to string) string {
	return `{"chat":{"network":"whatsapp","accountId":"account","conversationId":"conversation"},"term":` + term +
		`,"matchVersion":"literal_utf8_v1","fromInclusive":` + from + `,"toExclusive":` + to +
		`,"throughSequence":"` + through + `","order":"` + order + `","lastSequence":"` + lastSequence + `","lastSourceTimeOrder":` + sourceTime + `}`
}

func decodeLocalSearchTestRequest(t *testing.T, encoded string) (localContextScope, localContextSearchRequest, localmatrix.ContextSearchQuery) {
	t.Helper()
	scope, request, query, err := decodeLocalContextQuery(encoded)
	if err != nil {
		t.Fatalf("decodeLocalContextQuery: %v", err)
	}
	searchRequest, ok := request.(localContextSearchRequest)
	if !ok {
		t.Fatalf("request has type %T, want localContextSearchRequest", request)
	}
	searchQuery, ok := query.(localmatrix.ContextSearchQuery)
	if !ok {
		t.Fatalf("query has type %T, want ContextSearchQuery", query)
	}
	return scope, searchRequest, searchQuery
}

func TestDecodeLocalSearchAcceptsWellFormedUnicodeTokens(t *testing.T) {
	for _, test := range []struct {
		name string
		raw  string
		want string
	}{
		{name: "literal Chinese scalar", raw: `"明"`, want: "明"},
		{name: "escaped ordinary scalar", raw: `"\u660e"`, want: "明"},
		{name: "escaped surrogate pair", raw: `"\uD83D\uDE00"`, want: "😀"},
		{name: "literal non BMP scalar", raw: `"😀"`, want: "😀"},
		{name: "escaped replacement scalar", raw: `"\uFFFD"`, want: "�"},
		{name: "literal replacement scalar", raw: `"�"`, want: "�"},
		{name: "escaped backslash", raw: `"\\uD800"`, want: `\uD800`},
	} {
		t.Run(test.name, func(t *testing.T) {
			encoded := localSearchRequestJSON(test.raw, "null", "null", "")
			_, request, query := decodeLocalSearchTestRequest(t, encoded)
			if request.Term != test.want || query.Term != test.want {
				t.Fatalf("term = %q, query term = %q; want %q", request.Term, query.Term, test.want)
			}
		})
	}
}

func TestDecodeLocalSearchRejectsInvalidTermTokensBeforeJSONReplacement(t *testing.T) {
	for _, term := range []string{
		`"\uD800"`, `"\uDC00"`, `"\uD800x"`, `"\uDC00\uD800"`, `""`, `"\u0000"`, `1`,
	} {
		if _, _, _, err := decodeLocalContextQuery(localSearchRequestJSON(term, "null", "null", "")); err == nil {
			t.Errorf("invalid term token accepted: %s", term)
		}
	}
	tooLong := `"` + strings.Repeat("x", 257) + `"`
	if _, _, _, err := decodeLocalContextQuery(localSearchRequestJSON(tooLong, "null", "null", "")); err == nil {
		t.Fatal("term over 256 UTF-8 bytes was accepted")
	}
	invalidUTF8 := localSearchRequestJSON(`"needle"`, "null", "null", "")
	invalidUTF8 = strings.Replace(invalidUTF8, "needle", string([]byte{0xff}), 1)
	if _, _, _, err := decodeLocalContextQuery(invalidUTF8); err == nil {
		t.Fatal("malformed raw UTF-8 was accepted")
	}
}

func TestDecodeLocalSearchValidatesNestedCursorTermToken(t *testing.T) {
	term := `"\uD83D\uDE00"`
	validCursor := localSearchCursorJSON(term, "3", "sequence", "2", "null", "null", "null")
	encoded := localSearchRequestJSON(term, `"3"`, validCursor, "")
	_, request, query := decodeLocalSearchTestRequest(t, encoded)
	if request.Cursor == nil || request.Cursor.Term != "😀" || query.Cursor == nil || query.Cursor.Term != "😀" || query.Cursor.LastSequence != 2 {
		t.Fatalf("valid cursor was not preserved: request=%+v query=%+v", request.Cursor, query.Cursor)
	}

	for _, invalid := range []string{`"\uD800"`, `"\uDC00"`} {
		cursor := localSearchCursorJSON(invalid, "3", "sequence", "2", "null", "null", "null")
		if _, _, _, err := decodeLocalContextQuery(localSearchRequestJSON(term, `"3"`, cursor, "")); err == nil {
			t.Errorf("invalid cursor term token accepted: %s", invalid)
		}
	}
}

func TestDecodeLocalSearchBindsCursorAndNormalizedRange(t *testing.T) {
	term := `"needle"`
	from := `"2026-10-01T00:00:00Z"`
	to := `"2026-10-02T00:00:00Z"`
	fromOrder := `"2026-10-01T00:00:00.000000000Z"`
	toOrder := `"2026-10-02T00:00:00.000000000Z"`
	sourceTime := `"2026-10-01T12:00:00.123456789Z"`
	bounds := `"fromInclusive":` + from + `,"toExclusive":` + to + `,`
	cursor := localSearchCursorJSON(term, "3", "source_time_sequence", "2", sourceTime, fromOrder, toOrder)
	_, request, query := decodeLocalSearchTestRequest(t, localSearchRequestJSON(term, `"3"`, cursor, bounds))
	if request.FromInclusive == nil || *request.FromInclusive != "2026-10-01T00:00:00Z" || query.FromInclusive == nil ||
		query.FromInclusive.UTC().Format(contextTimeOrderLayout) != "2026-10-01T00:00:00.000000000Z" || query.Cursor == nil ||
		query.Cursor.FromInclusive != "2026-10-01T00:00:00.000000000Z" || query.Cursor.LastSourceTimeOrder != "2026-10-01T12:00:00.123456789Z" {
		t.Fatalf("range or cursor did not preserve normalized key: request=%+v query=%+v", request, query)
	}

	invalid := []string{
		localSearchRequestJSON(term, `"3"`, cursor, `"fromInclusive":`+from+`,`),
		localSearchRequestJSON(term, `"3"`, cursor, `"fromInclusive":null,"toExclusive":`+to+`,`),
		localSearchRequestJSON(`"other"`, `"3"`, cursor, bounds),
		localSearchRequestJSON(term, `"4"`, cursor, bounds),
		localSearchRequestJSON(term, `"3"`, strings.Replace(cursor, `"source_time_sequence"`, `"sequence"`, 1), bounds),
		localSearchRequestJSON(term, `"3"`, strings.Replace(cursor, `"lastSequence":"2"`, `"lastSequence":"4"`, 1), bounds),
		localSearchRequestJSON(term, `"3"`, strings.Replace(cursor, fromOrder, `"2026-09-30T00:00:00.000000000Z"`, 1), bounds),
		localSearchRequestJSON(term, `"3"`, strings.Replace(cursor, `"chat":{"network":"whatsapp"`, `"chat":{"network":"instagram"`, 1), bounds),
	}
	for _, bad := range invalid {
		if _, _, _, err := decodeLocalContextQuery(bad); err == nil {
			t.Errorf("misbound search query/cursor accepted: %s", bad)
		}
	}
}

func TestEncodeLocalSearchProjectsBoundedHitsAndContentFreeFailures(t *testing.T) {
	term := `"needle"`
	encodedRequest := localSearchRequestJSON(term, "null", "null", "")
	scope, request, _ := decodeLocalSearchTestRequest(t, encodedRequest)
	row := localmatrix.ContextRow{RowKind: "event", Message: localmatrix.LocalMessage{Sequence: 1, InboundMessage: localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: "account", PortalID: "conversation", MessageID: "message-1", PartID: "part-1",
		SourceTime: time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC), Text: "literal needle result",
	}}}
	search := localmatrix.ContextSearchResult{
		ThroughSequence: 2, Rows: []localmatrix.ContextRow{row}, ScannedCandidateCount: 1, ScanComplete: false,
		NextCursor: &localmatrix.ContextSearchCursor{
			Network: "whatsapp", AccountID: "account", PortalID: "conversation", Term: "needle", MatchVersion: "literal_utf8_v1",
			ThroughSequence: 2, LastSequence: 1, Order: "sequence",
		},
	}
	encoded, err := encodeLocalContext(scope, request, search)
	if err != nil {
		t.Fatalf("encode search success: %v", err)
	}
	var response map[string]any
	if err := json.Unmarshal([]byte(encoded), &response); err != nil {
		t.Fatal(err)
	}
	hits, ok := response["hits"].([]any)
	if !ok || len(hits) != 1 || response["status"] != "ok" || response["coverage"] != "local_partial" || response["term"] != "needle" || response["scannedCandidateCount"] != float64(1) {
		t.Fatalf("unexpected search projection: %s", encoded)
	}
	cursor, ok := response["nextCursor"].(map[string]any)
	if !ok || cursor["lastSequence"] != "1" || cursor["lastSourceTimeOrder"] != nil || response["requestedCursor"] != nil {
		t.Fatalf("search cursor projection mismatch: %s", encoded)
	}

	failure, err := encodeLocalContext(scope, request, localmatrix.ContextFailureResult{Status: "scope_mismatch"})
	if err != nil {
		t.Fatal(err)
	}
	var failed map[string]any
	if err := json.Unmarshal([]byte(failure), &failed); err != nil {
		t.Fatal(err)
	}
	for _, forbidden := range []string{"term", "requestedCursor", "hits", "nextCursor"} {
		if _, present := failed[forbidden]; present {
			t.Errorf("content-free failure retained %q: %s", forbidden, failure)
		}
	}
	if failed["status"] != "scope_mismatch" || strings.Contains(failure, "needle") {
		t.Fatalf("failure leaked search content or status: %s", failure)
	}
}

func TestEncodeLocalSearchRejectsUnmatchedRowsAndOversizedPages(t *testing.T) {
	encodedRequest := strings.Replace(localSearchRequestJSON(`"needle"`, "null", "null", ""), `"limit":2`, `"limit":4`, 1)
	scope, request, _ := decodeLocalSearchTestRequest(t, encodedRequest)
	base := localmatrix.LocalMessage{Sequence: 1, InboundMessage: localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: "account", PortalID: "conversation", MessageID: "message", PartID: "part",
		SourceTime: time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC), Text: "does not match",
	}}
	_, err := encodeLocalContext(scope, request, localmatrix.ContextSearchResult{
		ThroughSequence: 1, Rows: []localmatrix.ContextRow{{RowKind: "event", Message: base}}, ScannedCandidateCount: 1, ScanComplete: true,
	})
	if err == nil {
		t.Fatal("unmatched search hit was projected")
	}

	rows := make([]localmatrix.ContextRow, 4)
	for index := range rows {
		message := base
		message.Sequence = int64(index + 1)
		message.MessageID = "message-" + strconv.Itoa(index+1)
		message.Text = strings.Repeat("x", 20000) + "needle"
		rows[index] = localmatrix.ContextRow{RowKind: "event", Message: message}
	}
	encoded, err := encodeLocalContext(scope, request, localmatrix.ContextSearchResult{
		ThroughSequence: 4, Rows: rows, ScannedCandidateCount: 4, ScanComplete: false,
		NextCursor: &localmatrix.ContextSearchCursor{
			Network: "whatsapp", AccountID: "account", PortalID: "conversation", Term: "needle", MatchVersion: "literal_utf8_v1",
			ThroughSequence: 4, LastSequence: 4, Order: "sequence",
		},
	})
	if err != nil {
		t.Fatalf("encode oversized search page: %v", err)
	}
	if len(encoded) > maxLocalContextResultBytes {
		t.Fatalf("budget failure exceeded result bound: %d", len(encoded))
	}
	var response map[string]any
	if err := json.Unmarshal([]byte(encoded), &response); err != nil {
		t.Fatal(err)
	}
	if response["status"] != "budget_exceeded" || strings.Contains(encoded, "needle") {
		t.Fatalf("oversized search page was not replaced content-free: %s", encoded)
	}
	for _, forbidden := range []string{"term", "requestedCursor", "hits", "nextCursor"} {
		if _, present := response[forbidden]; present {
			t.Errorf("budget failure retained %q", forbidden)
		}
	}
}

func TestEncodeLocalSearchComparesCursorSequencesAsNumbers(t *testing.T) {
	term := `"needle"`
	cursor := localSearchCursorJSON(term, "10", "sequence", "9", "null", "null", "null")
	scope, request, _ := decodeLocalSearchTestRequest(t, localSearchRequestJSON(term, `"10"`, cursor, ""))
	row := localmatrix.ContextRow{RowKind: "event", Message: localmatrix.LocalMessage{Sequence: 10, InboundMessage: localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: "account", PortalID: "conversation", MessageID: "message-10", PartID: "part-10",
		SourceTime: time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC), Text: "needle at ten",
	}}}
	result := localmatrix.ContextSearchResult{
		ThroughSequence: 10, Rows: []localmatrix.ContextRow{row}, ScannedCandidateCount: 1, ScanComplete: false,
		NextCursor: &localmatrix.ContextSearchCursor{
			Network: "whatsapp", AccountID: "account", PortalID: "conversation", Term: "needle", MatchVersion: "literal_utf8_v1",
			ThroughSequence: 10, LastSequence: 10, Order: "sequence",
		},
	}
	if _, err := encodeLocalContext(scope, request, result); err != nil {
		t.Fatalf("numeric sequence cursor rejected at ten: %v", err)
	}
}

func TestEncodeLocalSearchDateCursorUsesTimeThenSequence(t *testing.T) {
	term := `"needle"`
	from := `"2026-10-01T00:00:00Z"`
	to := `"2026-10-02T00:00:00Z"`
	fromOrder := `"2026-10-01T00:00:00.000000000Z"`
	toOrder := `"2026-10-02T00:00:00.000000000Z"`
	requestedTime := `"2026-10-01T10:00:00.000000000Z"`
	requested := localSearchCursorJSON(term, "20", "source_time_sequence", "20", requestedTime, fromOrder, toOrder)
	bounds := `"fromInclusive":` + from + `,"toExclusive":` + to + `,`
	scope, request, _ := decodeLocalSearchTestRequest(t, localSearchRequestJSON(term, `"20"`, requested, bounds))
	hitTime := "2026-10-01T11:00:00.000000000Z"
	row := localmatrix.ContextRow{
		RowKind: "event", SourceTimeOrder: hitTime,
		Message: localmatrix.LocalMessage{Sequence: 15, InboundMessage: localmatrix.InboundMessage{
			Network: "whatsapp", AccountID: "account", PortalID: "conversation", MessageID: "message-15", PartID: "part-15",
			SourceTime: time.Date(2026, 10, 1, 11, 0, 0, 0, time.UTC), Text: "needle later, lower sequence",
		}},
	}
	result := localmatrix.ContextSearchResult{
		ThroughSequence: 20, Rows: []localmatrix.ContextRow{row}, ScannedCandidateCount: 1, ScanComplete: false,
		NextCursor: &localmatrix.ContextSearchCursor{
			Network: "whatsapp", AccountID: "account", PortalID: "conversation", Term: "needle", MatchVersion: "literal_utf8_v1",
			FromInclusive: "2026-10-01T00:00:00.000000000Z", ToExclusive: "2026-10-02T00:00:00.000000000Z",
			ThroughSequence: 20, LastSequence: 15, Order: "source_time_sequence", LastSourceTimeOrder: hitTime,
		},
	}
	if _, err := encodeLocalContext(scope, request, result); err != nil {
		t.Fatalf("later timestamp with lower sequence rejected: %v", err)
	}
}

func TestEncodeLocalSearchAllowsEmptyZeroWatermark(t *testing.T) {
	scope, request, _ := decodeLocalSearchTestRequest(t, localSearchRequestJSON(`"needle"`, "null", "null", ""))
	result := localmatrix.ContextSearchResult{ScanComplete: true}
	if _, err := encodeLocalContext(scope, request, result); err != nil {
		t.Fatalf("empty completed zero-watermark search rejected: %v", err)
	}
	for _, invalid := range []localmatrix.ContextSearchResult{
		{ScannedCandidateCount: 1, ScanComplete: true},
		{ScannedCandidateCount: 0, ScanComplete: false},
	} {
		if _, err := encodeLocalContext(scope, request, invalid); err == nil {
			t.Errorf("invalid zero-watermark result accepted: %+v", invalid)
		}
	}
}
