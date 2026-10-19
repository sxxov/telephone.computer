package mobile

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func localTimeContextRequest(runtime *Runtime, accountID string, fields map[string]any) string {
	request := map[string]any{
		"version":      1,
		"connectionId": runtime.connectionID,
		"generation":   runtime.generation,
		"accountId":    accountID,
		"chat": map[string]string{
			"network": "whatsapp", "accountId": accountID, "conversationId": "conversation",
		},
	}
	for key, value := range fields {
		request[key] = value
	}
	encoded, err := json.Marshal(request)
	if err != nil {
		panic(err)
	}
	return string(encoded)
}

func readLocalTimeContext(t *testing.T, runtime *Runtime, accountID string, fields map[string]any) map[string]any {
	t.Helper()
	encoded, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, accountID, localTimeContextRequest(runtime, accountID, fields))
	if err != nil {
		t.Fatalf("ReadLocalContext: %v", err)
	}
	var result map[string]any
	if err := json.Unmarshal([]byte(encoded), &result); err != nil {
		t.Fatalf("decode local context result %q: %v", encoded, err)
	}
	return result
}

func saveLocalTimeContextEvent(t *testing.T, runtime *Runtime, accountID, messageID, text string, at time.Time) {
	t.Helper()
	if _, err := runtime.store.SaveInbound(t.Context(), localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: accountID, PortalID: "conversation", ReceiverID: accountID,
		MessageID: messageID, PartID: "", SenderID: "peer", SourceTime: at, Text: text,
	}); err != nil {
		t.Fatalf("save local context event %s: %v", messageID, err)
	}
}

func resultRow(t *testing.T, result map[string]any, index int) map[string]any {
	t.Helper()
	rows, ok := result["rows"].([]any)
	if !ok || index >= len(rows) {
		t.Fatalf("result has no row %d: %+v", index, result)
	}
	row, ok := rows[index].(map[string]any)
	if !ok {
		t.Fatalf("result row %d is not an object: %+v", index, rows[index])
	}
	return row
}

func TestResolveLocalContextDateUsesCivilDayBounds(t *testing.T) {
	tests := []struct {
		name string
		date string
		zone string
		from string
		to   string
	}{
		{
			name: "UTC",
			date: "2026-02-28",
			zone: "UTC",
			from: "2026-02-28T00:00:00Z",
			to:   "2026-03-01T00:00:00Z",
		},
		{
			name: "positive fourteen hour offset",
			date: "2026-01-01",
			zone: "+14:00",
			from: "2025-12-31T10:00:00Z",
			to:   "2026-01-01T10:00:00Z",
		},
		{
			name: "negative twelve hour offset",
			date: "2026-01-01",
			zone: "-12:00",
			from: "2026-01-01T12:00:00Z",
			to:   "2026-01-02T12:00:00Z",
		},
		{
			name: "spring forward",
			date: "2026-03-08",
			zone: "America/New_York",
			from: "2026-03-08T05:00:00Z",
			to:   "2026-03-09T04:00:00Z",
		},
		{
			name: "fall back",
			date: "2026-11-01",
			zone: "America/New_York",
			from: "2026-11-01T04:00:00Z",
			to:   "2026-11-02T05:00:00Z",
		},
		{
			name: "repeated midnight",
			date: "2020-11-01",
			zone: "America/Havana",
			from: "2020-11-01T04:00:00Z",
			to:   "2020-11-02T05:00:00Z",
		},
		{
			name: "skipped midnight",
			date: "2018-11-04",
			zone: "America/Sao_Paulo",
			from: "2018-11-04T03:00:00Z",
			to:   "2018-11-05T02:00:00Z",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			from, to, err := resolveLocalContextDate(test.date, test.zone)
			if err != nil {
				t.Fatalf("resolveLocalContextDate(%q, %q): %v", test.date, test.zone, err)
			}
			if got := from.UTC().Format(time.RFC3339Nano); got != test.from {
				t.Errorf("fromInclusive = %s, want %s", got, test.from)
			}
			if got := to.UTC().Format(time.RFC3339Nano); got != test.to {
				t.Errorf("toExclusive = %s, want %s", got, test.to)
			}
			if !from.Before(to) {
				t.Fatalf("resolved day is empty or reversed: %s to %s", from, to)
			}
		})
	}
}

func TestResolveLocalContextDateRejectsUnavailableCivilDates(t *testing.T) {
	for _, test := range []struct {
		date string
		zone string
	}{
		{date: "2011-12-30", zone: "Pacific/Apia"},
		{date: "2026-02-30", zone: "UTC"},
		{date: "2026-01-01", zone: "Mars/Olympus"},
		{date: "2026-01-01", zone: "Local"},
		{date: "2026-01-01", zone: "+14:01"},
		{date: "2026-01-01", zone: "-00:00"},
		{date: "2026-1-01", zone: "UTC"},
	} {
		if from, to, err := resolveLocalContextDate(test.date, test.zone); err == nil {
			t.Errorf("resolveLocalContextDate(%q, %q) = %s, %s, nil; want unavailable", test.date, test.zone, from, to)
		}
	}
}

func TestReadLocalDateContextPaginatesWithExactCivilBounds(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456792")
	accountID := string(login.ID)
	saveLocalTimeContextEvent(t, runtime, accountID, "fraction-789", "first", time.Date(2025, 12, 31, 10, 0, 0, 123456789, time.UTC))
	saveLocalTimeContextEvent(t, runtime, accountID, "fraction-790", "second", time.Date(2025, 12, 31, 10, 0, 0, 123456790, time.UTC))
	saveLocalTimeContextEvent(t, runtime, accountID, "upper-bound", "outside", time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC))

	first := readLocalTimeContext(t, runtime, accountID, map[string]any{
		"throughSequence": nil, "kind": "local_date", "date": "2026-01-01", "timeZone": "+14:00",
		"limit": 1, "cursor": nil,
	})
	if first["status"] != "ok" || first["kind"] != "local_date" || first["coverage"] != "local_partial" || first["date"] != "2026-01-01" || first["timeZone"] != "+14:00" {
		t.Fatalf("date query result scope/status: %+v", first)
	}
	if first["fromInclusive"] != "2025-12-31T10:00:00.000000000Z" || first["toExclusive"] != "2026-01-01T10:00:00.000000000Z" {
		t.Fatalf("+14:00 civil bounds = %v .. %v", first["fromInclusive"], first["toExclusive"])
	}
	if first["requestedCursor"] != nil || first["throughSequence"] != "3" {
		t.Fatalf("first date page cursor/watermark = %+v", first)
	}
	firstRow := resultRow(t, first, 0)
	if firstRow["text"] != "first" || firstRow["sourceTimeOrder"] != "2025-12-31T10:00:00.123456789Z" {
		t.Fatalf("first date page row lost nanosecond ordering: %+v", firstRow)
	}
	firstCursor, ok := first["nextCursor"].(map[string]any)
	if !ok || firstCursor["sequence"] != "1" || firstCursor["date"] != "2026-01-01" || firstCursor["timeZone"] != "+14:00" {
		t.Fatalf("date cursor did not bind source key, day, and zone: %+v", first["nextCursor"])
	}
	if firstCursor["fromInclusive"] != first["fromInclusive"] || firstCursor["toExclusive"] != first["toExclusive"] || firstCursor["sourceTimeOrder"] != firstRow["sourceTimeOrder"] {
		t.Fatalf("date cursor bounds/order do not match first row: %+v", firstCursor)
	}

	second := readLocalTimeContext(t, runtime, accountID, map[string]any{
		"throughSequence": first["throughSequence"], "kind": "local_date", "date": "2026-01-01", "timeZone": "+14:00",
		"limit": 1, "cursor": firstCursor,
	})
	if second["status"] != "ok" || second["requestedCursor"] == nil || second["nextCursor"] != nil {
		t.Fatalf("second date page cursor state: %+v", second)
	}
	if row := resultRow(t, second, 0); row["text"] != "second" || row["sourceTimeOrder"] != "2025-12-31T10:00:00.123456790Z" {
		t.Fatalf("second date page row = %+v", row)
	}

	late := time.Date(2025, 12, 31, 10, 0, 0, 123456788, time.UTC)
	saveLocalTimeContextEvent(t, runtime, accountID, "late-append", "late append", late)
	changed := readLocalTimeContext(t, runtime, accountID, map[string]any{
		"throughSequence": first["throughSequence"], "kind": "local_date", "date": "2026-01-01", "timeZone": "+14:00",
		"limit": 1, "cursor": firstCursor,
	})
	if changed["status"] != "changed" || changed["throughSequence"] != nil || changed["rows"] != nil || changed["nextCursor"] != nil {
		t.Fatalf("append after captured watermark did not fail content-free: %+v", changed)
	}
}

func TestReadLocalDateRangeAndOffsetContextDecodeStrictly(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456793")
	accountID := string(login.ID)
	firstTime := time.Date(2026, 9, 1, 12, 0, 0, 123456789, time.UTC)
	secondTime := time.Date(2026, 9, 1, 12, 0, 0, 123456790, time.UTC)
	saveLocalTimeContextEvent(t, runtime, accountID, "range-first", "range first", firstTime)
	saveLocalTimeContextEvent(t, runtime, accountID, "range-second", "range second", secondTime)
	saveLocalTimeContextEvent(t, runtime, accountID, "range-upper-bound", "outside range", time.Date(2026, 9, 1, 12, 0, 0, 123456791, time.UTC))

	rangePage := readLocalTimeContext(t, runtime, accountID, map[string]any{
		"throughSequence": nil, "kind": "local_date_range",
		"fromInclusive": "2026-09-01T12:00:00.123456789Z", "toExclusive": "2026-09-01T12:00:00.123456791Z",
		"limit": 1, "cursor": nil,
	})
	if rangePage["status"] != "ok" || rangePage["kind"] != "local_date_range" || rangePage["coverage"] != "local_partial" {
		t.Fatalf("nanosecond date range result = %+v", rangePage)
	}
	if rangePage["fromInclusive"] != "2026-09-01T12:00:00.123456789Z" || rangePage["toExclusive"] != "2026-09-01T12:00:00.123456791Z" {
		t.Fatalf("date range echo = %v .. %v", rangePage["fromInclusive"], rangePage["toExclusive"])
	}
	if row := resultRow(t, rangePage, 0); row["text"] != "range first" || row["sourceTimeOrder"] != "2026-09-01T12:00:00.123456789Z" {
		t.Fatalf("half-open range returned wrong row: %+v", row)
	}
	rangeCursor, ok := rangePage["nextCursor"].(map[string]any)
	if !ok || rangeCursor["sequence"] != "1" || rangeCursor["fromInclusive"] != "2026-09-01T12:00:00.123456789Z" || rangeCursor["toExclusive"] != "2026-09-01T12:00:00.123456791Z" {
		t.Fatalf("range cursor did not bind nanosecond bounds: %+v", rangePage["nextCursor"])
	}
	rangePage2 := readLocalTimeContext(t, runtime, accountID, map[string]any{
		"throughSequence": rangePage["throughSequence"], "kind": "local_date_range",
		"fromInclusive": rangePage["fromInclusive"], "toExclusive": rangePage["toExclusive"],
		"limit": 1, "cursor": rangeCursor,
	})
	if row := resultRow(t, rangePage2, 0); row["text"] != "range second" || row["sourceTimeOrder"] != "2026-09-01T12:00:00.123456790Z" {
		t.Fatalf("continued half-open range = %+v", row)
	}
	if rangePage2["nextCursor"] != nil {
		t.Fatalf("half-open range included the exact upper-bound row: %+v", rangePage2)
	}
	saveLocalTimeContextEvent(t, runtime, accountID, "offset-tail", "offset tail", time.Date(2026, 9, 1, 12, 0, 1, 0, time.UTC))

	anchor := map[string]any{
		"chat":      map[string]string{"network": "whatsapp", "accountId": accountID, "conversationId": "conversation"},
		"messageId": "range-first", "partId": "",
	}
	offsetPage := readLocalTimeContext(t, runtime, accountID, map[string]any{
		"throughSequence": nil, "kind": "local_offset", "anchor": anchor, "offset": 1,
		"limit": 1, "cursorSequence": nil,
	})
	if offsetPage["status"] != "ok" || offsetPage["kind"] != "local_offset" || offsetPage["coverage"] != "local_partial" || offsetPage["requestedCursorSequence"] != nil {
		t.Fatalf("offset page contract = %+v", offsetPage)
	}
	if row := resultRow(t, offsetPage, 0); row["sequence"] != "2" || row["text"] != "range second" {
		t.Fatalf("positive observation offset = %+v", row)
	}
	if offsetPage["nextCursorSequence"] != "2" {
		t.Fatalf("offset next cursor = %v", offsetPage["nextCursorSequence"])
	}

	badRange := localTimeContextRequest(runtime, accountID, map[string]any{
		"throughSequence": nil, "kind": "local_date_range",
		"fromInclusive": "2026-09-01T00:00:00Z", "toExclusive": "2026-10-03T00:00:00Z",
		"limit": 1, "cursor": nil,
	})
	if _, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, accountID, badRange); err == nil {
		t.Fatal("date range longer than 31 days was accepted")
	}
	invalidCursor := map[string]any{"sourceTimeOrder": "2026-09-01T12:00:00.123456789Z", "sequence": "1", "fromInclusive": "2026-09-01T12:00:00.123456789Z", "toExclusive": "2026-09-01T12:00:00.123456791Z"}
	invalidCursor["toExclusive"] = "2026-09-01T12:00:00.123456792Z"
	badCursor := localTimeContextRequest(runtime, accountID, map[string]any{
		"throughSequence": rangePage["throughSequence"], "kind": "local_date_range",
		"fromInclusive": rangePage["fromInclusive"], "toExclusive": rangePage["toExclusive"],
		"limit": 1, "cursor": invalidCursor,
	})
	if _, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, accountID, badCursor); err == nil {
		t.Fatal("date cursor whose bounds differ from its query was accepted")
	}
}

func TestRuntimeOwnsContextTimeIndexLifecycle(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	if err := runtime.store.StartContextTimeIndex(context.Background()); err != nil {
		t.Fatalf("starting an already-running runtime index: %v", err)
	}
	if err := runtime.Close(); err != nil {
		t.Fatalf("closing runtime and draining its context index: %v", err)
	}
	if err := runtime.store.StartContextTimeIndex(context.Background()); err == nil {
		t.Fatal("restarting the runtime context index after close succeeded")
	}
}

func TestRuntimeConcurrentCloseReplaysContextIndexFailure(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.store.SaveInbound(context.Background(), localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: "owner", PortalID: "conversation", ReceiverID: "owner",
		MessageID: "close-error", PartID: "", SenderID: "peer", SourceTime: time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC), Text: "event",
	}); err != nil {
		t.Fatal(err)
	}
	var sequence int64
	if err := runtime.db.QueryRow(`SELECT sequence FROM local_event WHERE message_id='close-error'`).Scan(&sequence); err != nil {
		t.Fatal(err)
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`UPDATE local_event SET receiver_id='foreign' WHERE sequence=?`, sequence); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE local_context_time_index_progress SET target_sequence=?,cursor_sequence=0 WHERE id=1`, sequence); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	runtime, err = openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	var indexErr error
	for time.Now().Before(deadline) {
		indexErr = runtime.store.StartContextTimeIndex(context.Background())
		if indexErr != nil {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if indexErr == nil {
		t.Fatal("context index did not report the corrupt backfill row")
	}

	const closers = 8
	start := make(chan struct{})
	errorsByCloser := make([]error, closers)
	var wait sync.WaitGroup
	wait.Add(closers)
	for index := range errorsByCloser {
		go func(index int) {
			defer wait.Done()
			<-start
			errorsByCloser[index] = runtime.Close()
		}(index)
	}
	close(start)
	wait.Wait()
	for index, closeErr := range errorsByCloser {
		if !errors.Is(closeErr, indexErr) {
			t.Errorf("Close caller %d error = %v, want the memoized index error %v", index, closeErr, indexErr)
		}
		if index > 0 && closeErr.Error() != errorsByCloser[0].Error() {
			t.Errorf("Close caller %d error = %v, want the same result as caller 0: %v", index, closeErr, errorsByCloser[0])
		}
	}
}
