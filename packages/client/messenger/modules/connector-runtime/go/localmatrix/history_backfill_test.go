package localmatrix

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/rs/zerolog"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
)

type historyFixtureNetwork struct {
	bridgev2.NetworkConnector
}

func (*historyFixtureNetwork) Init(*bridgev2.Bridge)       {}
func (*historyFixtureNetwork) Start(context.Context) error { return nil }
func (*historyFixtureNetwork) GetDBMetaTypes() database.MetaTypes {
	return database.MetaTypes{}
}
func (*historyFixtureNetwork) GetName() bridgev2.BridgeName {
	return bridgev2.BridgeName{DisplayName: "Fixture", NetworkID: "fixture"}
}
func (*historyFixtureNetwork) GetCapabilities() *bridgev2.NetworkGeneralCapabilities {
	return &bridgev2.NetworkGeneralCapabilities{}
}

type historyFixtureAPI struct {
	bridgev2.NetworkAPI
	response *bridgev2.FetchMessagesResponse
	calls    int
	params   bridgev2.FetchMessagesParams
}

func (*historyFixtureAPI) GetUserInfo(context.Context, *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	return nil, nil
}

func (api *historyFixtureAPI) FetchMessages(_ context.Context, params bridgev2.FetchMessagesParams) (*bridgev2.FetchMessagesResponse, error) {
	api.calls++
	api.params = params
	return api.response, nil
}

func newHistoryBackfillFixture(t *testing.T) (context.Context, *sql.DB, *Store, *bridgev2.Bridge, *bridgev2.Portal, *bridgev2.UserLogin, *historyFixtureAPI) {
	t.Helper()
	ctx := context.Background()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	matrix, err := NewConnector(store, "whatsapp")
	if err != nil {
		t.Fatal(err)
	}
	bridgeID := networkid.BridgeID("telephone-computer-history-test")
	dbutilDB, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	bridge := bridgev2.NewBridge(bridgeID, dbutilDB, zerolog.Nop(), &bridgeconfig.BridgeConfig{
		CommandPrefix: "!bridge", SplitPortals: true,
	}, matrix, &historyFixtureNetwork{}, commands.NewProcessor)
	if err := bridge.StartConnectors(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bridge.StopWithTimeout(time.Second) })
	if matrix.GetCapabilities().BatchSending {
		t.Fatal("local Matrix connector unexpectedly advertises BatchSending")
	}
	key := networkid.PortalKey{ID: "chat-fixture", Receiver: "account-fixture"}
	roomID := matrix.GenerateDeterministicRoomID(key)
	if _, err := matrix.BotIntent().CreateRoom(ctx, &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
		t.Fatal(err)
	}
	portalRow := &database.Portal{BridgeID: bridgeID, PortalKey: key, MXID: roomID}
	if err := bridge.DB.Portal.Insert(ctx, portalRow); err != nil {
		t.Fatal(err)
	}
	portal := &bridgev2.Portal{Portal: portalRow, Bridge: bridge, Log: zerolog.Nop()}
	user := &bridgev2.User{User: &database.User{BridgeID: bridgeID, MXID: OwnerID}, Bridge: bridge}
	loginID := networkid.UserLoginID(key.Receiver)
	api := &historyFixtureAPI{}
	login := &bridgev2.UserLogin{
		UserLogin: &database.UserLogin{BridgeID: bridgeID, UserMXID: OwnerID, ID: loginID},
		Bridge:    bridge, User: user, Client: api, Log: zerolog.Nop(),
	}
	if err := bridge.DB.BackfillTask.EnsureExists(ctx, key, loginID); err != nil {
		t.Fatal(err)
	}
	return ctx, db, store, bridge, portal, login, api
}

func TestManualBackfillPersistsEachLocalPartBeforeCompletionCallback(t *testing.T) {
	ctx, db, store, bridge, portal, login, _ := newHistoryBackfillFixture(t)
	initial := &bridgev2.FetchMessagesResponse{
		Cursor: "fixture-cursor", HasMore: true,
		Messages: []*bridgev2.BackfillMessage{{
			ID: "message-one", Sender: bridgev2.EventSender{Sender: "peer-one"},
			Timestamp: time.Date(2026, 9, 29, 0, 0, 0, 0, time.UTC),
			ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{
				{ID: "text", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "first"}},
				{ID: "ignored", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "skip"}, DontBridge: true},
				{ID: "caption", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "third"}},
			}},
		}},
	}
	var callbackEventCount int
	var callbackTaskCursor string
	callbackCalled := false
	initial.CompleteCallback = func() {
		callbackCalled = true
		events, err := store.ReadEvents(ctx, "whatsapp", string(login.ID), 0, 10)
		if err != nil {
			t.Errorf("read local events in callback: %v", err)
			return
		}
		callbackEventCount = len(events)
		task, err := bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
		if err != nil {
			t.Errorf("read task in callback: %v", err)
			return
		}
		callbackTaskCursor = string(task.Cursor)
	}
	done := make(chan error, 1)
	bridge.WakeupBackfillQueue(&bridgev2.ManualBackfill{
		Source: login, Portal: portal, Data: initial, DoneCallback: func(err error) { done <- err },
	})
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("manual backfill: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("manual backfill did not finish")
	}
	if !callbackCalled || callbackEventCount != 2 || callbackTaskCursor != "" {
		t.Fatalf("callback observation: called=%v durable events=%d task cursor=%q", callbackCalled, callbackEventCount, callbackTaskCursor)
	}
	events, err := store.ReadEvents(ctx, "whatsapp", string(login.ID), 0, 10)
	if err != nil || len(events) != 2 || events[0].Text != "first" || events[1].Text != "third" {
		t.Fatalf("durable local parts after callback: %+v, %v", events, err)
	}
	task, err := bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
	if err != nil || task.Cursor != "fixture-cursor" {
		t.Fatalf("persisted bridge task cursor after callback: %+v, %v", task, err)
	}
	var mapped int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM message WHERE bridge_id=? AND room_id=? AND room_receiver=?`, bridge.ID, portal.ID, portal.Receiver).Scan(&mapped); err != nil || mapped != 3 {
		t.Fatalf("bridge mapping rows should include both sent parts and skipped part: %d, %v", mapped, err)
	}
}

func TestManualBackfillStorageFailureLeavesPartialDurabilityAndNoCompletion(t *testing.T) {
	ctx, db, store, bridge, portal, login, _ := newHistoryBackfillFixture(t)
	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_history_part BEFORE INSERT ON local_event WHEN NEW.message_id='message-fail' AND NEW.part_id='second' BEGIN SELECT RAISE(ABORT, 'fixture storage failure'); END`); err != nil {
		t.Fatal(err)
	}
	completeCalled := false
	response := &bridgev2.FetchMessagesResponse{
		Cursor: "cursor-must-not-advance", HasMore: true,
		Messages: []*bridgev2.BackfillMessage{{
			ID: "message-fail", Sender: bridgev2.EventSender{Sender: "peer-fail"},
			Timestamp: time.Date(2026, 9, 29, 0, 1, 0, 0, time.UTC),
			ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{
				{ID: "first", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "saved"}},
				{ID: "second", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "fails"}},
			}},
		}},
		CompleteCallback: func() { completeCalled = true },
	}
	done := make(chan error, 1)
	bridge.WakeupBackfillQueue(&bridgev2.ManualBackfill{
		Source: login, Portal: portal, Data: response, DoneCallback: func(err error) { done <- err },
	})
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("manual backfill hid injected local event failure")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("manual backfill did not return injected storage failure")
	}
	if completeCalled {
		t.Fatal("response completion callback ran after partial local persistence failure")
	}
	events, err := store.ReadEvents(ctx, "whatsapp", string(login.ID), 0, 10)
	if err != nil || len(events) != 1 || events[0].Text != "saved" {
		t.Fatalf("expected first part durable and second rejected: %+v, %v", events, err)
	}
	task, err := bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
	if err != nil || task.Cursor != "" {
		t.Fatalf("failed page advanced persisted source cursor: %+v, %v", task, err)
	}
}

func TestManualBackfillCharacterizesFetchResponses(t *testing.T) {
	tests := []struct {
		name              string
		response          *bridgev2.FetchMessagesResponse
		wantCursor        string
		wantDone          bool
		wantQueueDone     bool
		wantCompleteCalls int
		wantDoneCalls     int
	}{
		{
			name:          "nil response completes without cursor",
			wantDone:      true,
			wantQueueDone: true,
			wantDoneCalls: 1,
		},
		{
			name:              "empty response with more advances cursor",
			response:          &bridgev2.FetchMessagesResponse{Cursor: "empty-cursor", HasMore: true},
			wantCursor:        "empty-cursor",
			wantCompleteCalls: 1,
			wantDoneCalls:     1,
		},
		{
			name:          "pending response retains dispatched task",
			response:      &bridgev2.FetchMessagesResponse{Pending: true, Cursor: "pending-cursor"},
			wantDoneCalls: 0,
		},
		{
			name:          "slow fetch response retains dispatched task",
			response:      &bridgev2.FetchMessagesResponse{MoreRequiresSlowFetch: true, HasMore: true, Cursor: "slow-cursor"},
			wantQueueDone: true,
			wantDoneCalls: 0,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			ctx, _, _, bridge, portal, login, api := newHistoryBackfillFixture(t)
			api.response = test.response
			completeCalls := 0
			if test.response != nil {
				test.response.CompleteCallback = func() { completeCalls++ }
			}
			doneCalls := 0
			var doneErr error
			manual := &bridgev2.ManualBackfill{
				Source: login, Portal: portal, Data: nil,
				DoneCallback: func(err error) { doneCalls++; doneErr = err },
			}
			manual.Do(ctx)

			if api.calls != 1 || api.params.Forward || api.params.Portal != portal {
				t.Fatalf("FetchMessages observations: calls=%d forward=%v portal_matches=%v", api.calls, api.params.Forward, api.params.Portal == portal)
			}
			if completeCalls != test.wantCompleteCalls {
				t.Fatalf("response completion callback calls=%d, want %d", completeCalls, test.wantCompleteCalls)
			}
			if doneCalls != test.wantDoneCalls {
				t.Fatalf("manual done callback calls=%d, want %d", doneCalls, test.wantDoneCalls)
			}
			if doneErr != nil {
				t.Fatalf("manual done callback error=%v", doneErr)
			}
			task, err := bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
			if err != nil {
				t.Fatalf("read persisted bridge task: %v", err)
			}
			if task == nil || string(task.Cursor) != test.wantCursor || task.IsDone != test.wantDone || task.QueueDone != test.wantQueueDone {
				t.Fatalf("persisted bridge task=%+v, want cursor=%q done=%v queue_done=%v", task, test.wantCursor, test.wantDone, test.wantQueueDone)
			}
		})
	}
}

func TestManualBackfillDoesNotEnforceRequestedPageCount(t *testing.T) {
	ctx, db, store, bridge, portal, login, api := newHistoryBackfillFixture(t)
	bridge.Config.Backfill.Queue.BatchSize = MaxHistoryPageMessages
	messages := make([]*bridgev2.BackfillMessage, MaxHistoryPageMessages+1)
	for index := range messages {
		messages[index] = &bridgev2.BackfillMessage{
			ID:     networkid.MessageID(fmt.Sprintf("oversize-%03d", index)),
			Sender: bridgev2.EventSender{Sender: "peer-oversize"},
			Timestamp: time.Date(
				2026, 9, 29, 0, 0, index, 0, time.UTC,
			),
			ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{
				ID:      "text",
				Type:    event.EventMessage,
				Content: &event.MessageEventContent{Body: "synthetic history"},
			}}},
		}
	}
	api.response = &bridgev2.FetchMessagesResponse{
		Cursor: "oversize-cursor", HasMore: true, Messages: messages,
	}
	manual := &bridgev2.ManualBackfill{Source: login, Portal: portal, Data: nil}
	manual.Do(ctx)

	if api.calls != 1 || api.params.Count != MaxHistoryPageMessages {
		t.Fatalf("requested fetch count: calls=%d count=%d, want one call with %d", api.calls, api.params.Count, MaxHistoryPageMessages)
	}
	var durableEvents int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_event WHERE network=? AND account_id=?`, "whatsapp", string(login.ID)).Scan(&durableEvents); err != nil {
		t.Fatalf("count durable local events: %v", err)
	}
	if durableEvents != MaxHistoryPageMessages+1 {
		t.Fatalf("durable local events=%d, want all %d response messages", durableEvents, MaxHistoryPageMessages+1)
	}
	task, err := bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
	if err != nil || task.Cursor != "oversize-cursor" {
		t.Fatalf("bridge task cursor after oversized response: %+v, %v", task, err)
	}
	firstPage, err := store.ReadEvents(ctx, "whatsapp", string(login.ID), 0, MaxPageEvents)
	if err != nil || len(firstPage) != MaxPageEvents {
		t.Fatalf("app-facing local page should remain capped at %d events: count=%d, err=%v", MaxPageEvents, len(firstPage), err)
	}
}

func TestManualBackfillPartialMultipartReplayIsCutOffBeforeAggressiveDedup(t *testing.T) {
	ctx, db, store, bridge, portal, login, _ := newHistoryBackfillFixture(t)
	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_replayed_second_part BEFORE INSERT ON local_event WHEN NEW.message_id='multipart-replay' AND NEW.part_id='second' BEGIN SELECT RAISE(ABORT, 'fixture storage failure'); END`); err != nil {
		t.Fatal(err)
	}
	message := &bridgev2.BackfillMessage{
		ID: "multipart-replay", Sender: bridgev2.EventSender{Sender: "peer-replay"},
		Timestamp: time.Date(2026, 9, 29, 0, 2, 0, 0, time.UTC),
		ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{
			{ID: "first", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "first part"}},
			{ID: "second", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "second part"}},
		}},
	}
	firstPage := &bridgev2.FetchMessagesResponse{Cursor: "failed-page-cursor", HasMore: true, Messages: []*bridgev2.BackfillMessage{message}}
	var firstErr error
	(&bridgev2.ManualBackfill{
		Source: login, Portal: portal, Data: firstPage,
		DoneCallback: func(err error) { firstErr = err },
	}).Do(ctx)
	if firstErr == nil {
		t.Fatal("injected second-part storage failure was not reported")
	}
	firstPart, err := bridge.DB.Message.GetPartByID(ctx, login.ID, message.ID, "first")
	if err != nil || firstPart == nil {
		t.Fatalf("first bridge part was not persisted before failure: %+v, %v", firstPart, err)
	}
	secondPart, err := bridge.DB.Message.GetPartByID(ctx, login.ID, message.ID, "second")
	if err != nil || secondPart != nil {
		t.Fatalf("second bridge part unexpectedly persisted before retry: %+v, %v", secondPart, err)
	}
	localEvents, err := store.ReadEvents(ctx, "whatsapp", string(login.ID), 0, 10)
	if err != nil || len(localEvents) != 1 || localEvents[0].MessageID != string(message.ID) || localEvents[0].PartID != "first" {
		t.Fatalf("local durable parts after failure: %+v, %v", localEvents, err)
	}
	task, err := bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
	if err != nil || task.Cursor != "" {
		t.Fatalf("failed page advanced cursor before retry: %+v, %v", task, err)
	}

	if _, err := db.ExecContext(ctx, `DROP TRIGGER fail_replayed_second_part`); err != nil {
		t.Fatal(err)
	}
	replay := *message
	replayResponse := &bridgev2.FetchMessagesResponse{
		Cursor: "replay-cursor", HasMore: true, AggressiveDeduplication: true,
		Messages: []*bridgev2.BackfillMessage{&replay},
	}
	completeCalled := false
	replayResponse.CompleteCallback = func() { completeCalled = true }
	var replayErr error
	(&bridgev2.ManualBackfill{
		Source: login, Portal: portal, Data: replayResponse,
		DoneCallback: func(err error) { replayErr = err },
	}).Do(ctx)
	if !completeCalled || replayErr != nil {
		t.Fatalf("same-ID replay cutoff completion: complete=%v err=%v", completeCalled, replayErr)
	}
	secondPart, err = bridge.DB.Message.GetPartByID(ctx, login.ID, message.ID, "second")
	if err != nil || secondPart != nil {
		t.Fatalf("same-ID replay filled missing second bridge part: %+v, %v", secondPart, err)
	}
	localEvents, err = store.ReadEvents(ctx, "whatsapp", string(login.ID), 0, 10)
	if err != nil || len(localEvents) != 1 || localEvents[0].PartID != "first" {
		t.Fatalf("same-ID replay changed local part durability: %+v, %v", localEvents, err)
	}
	task, err = bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
	if err != nil || task.Cursor != "replay-cursor" {
		t.Fatalf("same-ID replay cursor after cutoff: %+v, %v", task, err)
	}
}

func TestManualBackfillSameTimestampCutsOffDistinctPageMessage(t *testing.T) {
	ctx, _, store, bridge, portal, login, _ := newHistoryBackfillFixture(t)
	bridge.Config.Backfill.Queue.MaxBatches = 2
	timestamp := time.Date(2026, 9, 29, 2, 0, 0, 0, time.UTC)
	initial := &bridgev2.BackfillMessage{
		ID: "first-at-timestamp", Sender: bridgev2.EventSender{Sender: "peer"}, Timestamp: timestamp,
		ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{
			{ID: "text", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "first"}},
		}},
	}
	var firstErr error
	firstDone := false
	(&bridgev2.ManualBackfill{
		Source: login, Portal: portal,
		Data: &bridgev2.FetchMessagesResponse{Cursor: "first-cursor", HasMore: true,
			Messages: []*bridgev2.BackfillMessage{initial}},
		DoneCallback: func(err error) { firstErr = err; firstDone = true },
	}).Do(ctx)
	if !firstDone || firstErr != nil {
		t.Fatalf("first page: done=%v err=%v", firstDone, firstErr)
	}
	request := HistoryRequest{
		Network: "whatsapp", AccountID: string(login.ID), PortalID: string(portal.ID),
		RequestID: "same-timestamp-page", MaxMessages: 1,
	}
	if _, err := store.ClaimHistoryRequest(ctx, request); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, request.Network, request.AccountID, request.PortalID,
		request.RequestID, HistoryQueued, HistoryRunning); err != nil {
		t.Fatal(err)
	}
	if err := store.RecordHistoryPageExpectation(ctx, request, HistoryPageExpectation{
		NextCursor: "second-cursor", HasMore: true,
		Messages: []HistoryExpectedMessage{{MessageID: "different-at-same-time", Parts: []HistoryExpectedPart{{PartID: "text"}}}},
	}); err != nil {
		t.Fatal(err)
	}
	other := &bridgev2.BackfillMessage{
		ID: "different-at-same-time", Sender: bridgev2.EventSender{Sender: "peer"}, Timestamp: timestamp,
		ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{
			{ID: "text", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "distinct"}},
		}},
	}
	completeCalled := false
	var secondErr error
	(&bridgev2.ManualBackfill{
		Source: login, Portal: portal,
		Data: &bridgev2.FetchMessagesResponse{Cursor: "second-cursor", HasMore: true,
			Messages: []*bridgev2.BackfillMessage{other}, CompleteCallback: func() { completeCalled = true }},
		DoneCallback: func(err error) { secondErr = err },
	}).Do(ctx)
	if !completeCalled || secondErr != nil {
		t.Fatalf("same-timestamp cutoff completion: callback=%v err=%v", completeCalled, secondErr)
	}
	task, err := bridge.DB.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
	if err != nil || task.Cursor != "second-cursor" {
		t.Fatalf("bridge cursor after same-timestamp cutoff: %+v, %v", task, err)
	}
	observed, err := store.CompareHistoryPageExpectation(ctx, request, string(bridge.ID))
	if err != nil || len(observed.Parts) != 1 || observed.Parts[0].Status != HistoryPartMissingMapping {
		t.Fatalf("distinct same-timestamp part was counted as observed: %+v, %v", observed, err)
	}
	localEvents, err := store.ReadEvents(ctx, request.Network, request.AccountID, 0, 10)
	if err != nil || len(localEvents) != 1 || localEvents[0].MessageID != "first-at-timestamp" {
		t.Fatalf("same-timestamp cutoff changed local events: %+v, %v", localEvents, err)
	}
	state, err := store.ReadHistoryState(ctx, request.Network, request.AccountID, request.PortalID)
	if err != nil || state.CheckpointGeneration != 0 {
		t.Fatalf("same-timestamp cutoff advanced app checkpoint: %+v, %v", state, err)
	}
}
