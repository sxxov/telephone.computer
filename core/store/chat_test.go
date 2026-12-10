package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/util/jsontime"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// observeChat runs ObserveChat on the inbox test chat with the id, with testNetworks, as observeUpdates does.
func observeChat(t testing.TB, s *Store, id string) <-chan observed[*corev1.ObserveChatResponse] {
	return observeUpdates(t, func(ctx context.Context, send func(*corev1.ObserveChatResponse) error) error {
		return s.ObserveChat(ctx, &corev1.ObserveChatRequest{ChatKey: formatInboxKey(id)}, testNetworks, nil, send)
	})
}

// describeChat writes a chat update's changes as describe does, naming the chat by its id.
func describeChat(update *corev1.ObserveChatResponse, id string) string {
	rowKeys := make([]string, len(update.GetRows()))
	for i, row := range update.GetRows() {
		rowKeys[i] = row.Key
	}
	return describeNamed(update.GetSnapshot(), rowKeys, update.GetChanges(), func(key string) string {
		if key == formatInboxKey(id) {
			return id
		}
		return key
	})
}

// chatRowCases are the bar's rows, each from one chat as the inbox tests write it; want leaves out the key, the
// account and the network's name, which every case shares.
var chatRowCases = map[string]struct {
	chat inboxChat
	want *corev1.ChatRow
}{
	"a group, with its picture": {
		chat: inboxChat{title: "Team Rocket", avatar: "mxc://example/team"},
		want: &corev1.ChatRow{Title: "Team Rocket", Initials: "TR", Avatar: "mxc://example/team", Kind: group}},
	"a direct chat": {
		chat: inboxChat{kind: string(database.RoomTypeDM), title: "Bobby"},
		want: &corev1.ChatRow{Title: "Bobby", Initials: "B", Kind: direct}},
	"a direct chat named by a number": {
		chat: inboxChat{kind: string(database.RoomTypeDM), title: "+60 12-345 6789"},
		want: &corev1.ChatRow{Title: "+60 12-345 6789", Kind: direct}},
	"muted for eight hours": {
		chat: inboxChat{title: "Team", mutedUntil: deriveMuteEnd(8 * time.Hour)},
		want: &corev1.ChatRow{Title: "Team", Initials: "T", Kind: group, Muted: true}},
	"muted for good": {
		chat: inboxChat{title: "Team", mutedUntil: func() time.Time { return event.MutedForever }},
		want: &corev1.ChatRow{Title: "Team", Initials: "T", Kind: group, Muted: true}},
	"a mute that has ended": {
		chat: inboxChat{title: "Team", mutedUntil: deriveMuteEnd(-time.Minute)},
		want: &corev1.ChatRow{Title: "Team", Initials: "T", Kind: group}},
}

func TestTheChatsRowCarriesWhatItsBarDraws(t *testing.T) {
	t.Parallel()
	for name, tc := range chatRowCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				tc.chat.id = "chat"
				if err := s.Write(t.Context(), writeChats(tc.chat)); err != nil {
					t.Fatal(err)
				}
				snapshot, err := receiveNext(observeChat(t, s, "chat"))
				want := proto.CloneOf(tc.want)
				want.Key, want.AccountKey = formatInboxKey("chat"), canon.FormatAccountKey(testNetwork, "account")
				want.NetworkName, want.Capabilities = "Test Network", &corev1.ChatCapabilities{Send: true}
				want.History = &corev1.ChatHistory{TotalEstimated: true, Sync: corev1.HistorySync_HISTORY_SYNC_DEFAULT}
				if rows := snapshot.GetRows(); err != nil || !snapshot.GetSnapshot() || len(rows) != 1 ||
					!proto.Equal(rows[0], want) {
					t.Errorf("got the snapshot %v (%v), want the one row %v", snapshot, err, want)
				}
			})
		})
	}
}

// A chat the phone does not hold has no row, so the conversation has nothing to show; once a chat goes, a snapshot of
// no row (smaller than its removal) closes the conversation.
func TestObserveChatSendsNoRowForAMissingChatOrOnceTheChatIsGone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writeChats(inboxChat{id: "chat", title: "Team"})); err != nil {
			t.Fatal(err)
		}
		if snapshot, err := receiveNext(observeChat(t, s, "missing")); err != nil ||
			describeChat(snapshot, "missing") != "snapshot " {
			t.Errorf("a missing chat: got %v (%v), want a snapshot of no row", snapshot, err)
		}
		updates := observeChat(t, s, "chat")
		if snapshot, err := receiveNext(updates); err != nil || describeChat(snapshot, "chat") != "snapshot chat" {
			t.Fatalf("got %v (%v), want a snapshot of the chat", snapshot, err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: testNetwork, LoginID: "account"})
			if err != nil {
				return err
			}
			id, err := q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: formatInboxKey("chat"), AccountID: account,
				Title: "Team", Capabilities: "{}"})
			if err != nil {
				return err
			}
			return q.DeleteChat(t.Context(), id)
		}); err != nil {
			t.Fatal(err)
		}
		if update, err := receiveNext(updates); err != nil || describeChat(update, "chat") != "snapshot " {
			t.Errorf("once the chat is gone: got %v (%v), want a snapshot of no row", update, err)
		}
	})
}

// A rename the source sends retitles the bar, its letters with it; a write to another chat sends the bar nothing.
func TestARenameRetitlesTheBarAndItsInitials(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writeChats(inboxChat{id: "chat", title: "Team"},
			inboxChat{id: "other", title: "Other"})); err != nil {
			t.Fatal(err)
		}
		updates := observeChat(t, s, "chat")
		if _, err := receiveNext(updates); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), writeChats(inboxChat{id: "other", title: "Others"})); err != nil {
			t.Fatal(err)
		}
		if update, err := receiveNext(updates); !errors.Is(err, errNoUpdate) {
			t.Errorf("got %q (%v) for another chat's rename, want nothing", describeChat(update, "chat"), err)
		}
		if err := s.Write(t.Context(), writeChats(inboxChat{id: "chat", title: "Night Shift"})); err != nil {
			t.Fatal(err)
		}
		update, err := receiveNext(updates)
		if got := describeChat(update, "chat"); err != nil || got != "update chat" ||
			update.GetRows()[0].Title != "Night Shift" || update.GetRows()[0].Initials != "NS" {
			t.Errorf("got %q %v (%v), want update chat, titled Night Shift with NS", got, update.GetRows(), err)
		}
	})
}

func TestATimedMuteEndsInTheBarWithNoWrite(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		muted := time.Now()
		if err := s.Write(t.Context(), writeChats(inboxChat{id: "chat", title: "Team",
			mutedUntil: deriveMuteEnd(time.Hour)})); err != nil {
			t.Fatal(err)
		}
		updates := observeChat(t, s, "chat")
		if snapshot, err := receiveNext(updates); err != nil || len(snapshot.GetRows()) != 1 || !snapshot.GetRows()[0].Muted {
			t.Fatalf("snapshot %v (%v), want the chat muted", snapshot.GetRows(), err)
		}
		time.Sleep(time.Until(muted.Add(time.Hour)))
		update, err := receiveNext(updates)
		if got := describeChat(update, "chat"); err != nil || got != "update chat" || update.GetRows()[0].Muted ||
			!time.Now().Equal(muted.Add(time.Hour)) {
			t.Errorf("got %q (%v) at %v, want update chat, unmuted, at the hour", got, err, time.Since(muted))
		}
		if update, err := receiveNext(updates); !errors.Is(err, errNoUpdate) {
			t.Errorf("got %q (%v) once the mute ended, want nothing until a write", describeChat(update, "chat"), err)
		}
	})
}

// writeHistoryChat writes a chat of four parts: one, two's a and b, and a send the network has not accepted. It returns
// the chat's id and the parts' rowids, in that order.
func writeHistoryChat(t *testing.T, s *Store) (int64, []int64) {
	var chat int64
	var rowids []int64
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		if err := writeChats(inboxChat{id: "chat", title: "Team"})(q); err != nil {
			return err
		}
		row, err := q.LoadChat(t.Context(), formatInboxKey("chat"))
		chat = row.ID
		for i, part := range []struct{ id, part string }{{"one", ""}, {"two", "a"}, {"two", "b"}, {"", ""}} {
			m := makeMessage("bob", int64(1000+i), "a")
			if part.id == "" {
				m = makeMessage("me", int64(1000+i), "a")
			}
			m.ChatID, m.Part = chat, part.part
			m.SourceID = sql.NullString{String: part.id, Valid: part.id != ""}
			rowid, err := q.InsertMessage(t.Context(), m)
			if err != nil {
				return err
			}
			rowids = append(rowids, rowid)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return chat, rowids
}

// The bar carries the history ring's numbers (RFC §6.4), each counting the chat's messages: one of two parts counts
// once, and so does a send the network has not accepted. Until its network has said so, the total is only what it has
// shown, and estimated; a chat a Space funds shows the credits its remaining messages cost.
func TestTheBarCountsTheChatsHistory(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		chat, _ := writeHistoryChat(t, s)
		updates := observeChat(t, s, "chat")
		history := func(when string, want *corev1.ChatHistory) {
			update, err := receiveNext(updates)
			if rows := update.GetRows(); err != nil || len(rows) != 1 || !proto.Equal(rows[0].History, want) {
				t.Errorf("%s: got %v (%v), want the history %v", when, rows, err, want)
			}
		}
		history("at first", &corev1.ChatHistory{Total: 3, Loaded: 3, TotalEstimated: true,
			Sync: corev1.HistorySync_HISTORY_SYNC_DEFAULT})
		write := func(write func(q *coredb.Queries) error) {
			if err := s.Write(t.Context(), write); err != nil {
				t.Fatal(err)
			}
		}
		write(func(q *coredb.Queries) error {
			if err := q.SetHistorySync(t.Context(),
				coredb.SetHistorySyncParams{ChatID: chat, Sync: corev1.HistorySync_HISTORY_SYNC_FULL}); err != nil {
				return err
			}
			return q.SetHistoryProgress(t.Context(), coredb.SetHistoryProgressParams{ChatID: chat, Pending: 5})
		})
		history("in full sync with five handed over", &corev1.ChatHistory{Total: 8, Loaded: 3, Loading: 5,
			TotalEstimated: true, Sync: corev1.HistorySync_HISTORY_SYNC_FULL})
		state, err := proto.Marshal(&apiv1.GetStateResponse{Funded: &apiv1.FundedChats{SelectAll: true}})
		if err != nil {
			t.Fatal(err)
		}
		write(func(q *coredb.Queries) error {
			return q.SetServerState(t.Context(), coredb.SetServerStateParams{Etag: `"1"`, State: state})
		})
		history("funded", &corev1.ChatHistory{Total: 8, Loaded: 3, Loading: 5, TotalEstimated: true,
			Sync: corev1.HistorySync_HISTORY_SYNC_FULL, Credits: &corev1.HistoryCredits{Messages: 5}})
		write(func(q *coredb.Queries) error {
			return q.SetHistoryProgress(t.Context(), coredb.SetHistoryProgressParams{ChatID: chat, Complete: true})
		})
		history("at the chat's start", &corev1.ChatHistory{Total: 3, Loaded: 3,
			Sync: corev1.HistorySync_HISTORY_SYNC_FULL, Credits: &corev1.HistoryCredits{}})
		write(func(q *coredb.Queries) error {
			return q.SetHistorySync(t.Context(), coredb.SetHistorySyncParams{ChatID: chat,
				Sync: corev1.HistorySync_HISTORY_SYNC_DEFAULT})
		})
		history("back to the default", &corev1.ChatHistory{Total: 3, Loaded: 3,
			Sync: corev1.HistorySync_HISTORY_SYNC_DEFAULT, Credits: &corev1.HistoryCredits{}})
	})
}

// The bar's count of loaded messages (chat.messages) follows each part's writes: a send taking the network's id, a part
// of a message arriving after it, and parts deleted, a message going with its last part.
func TestTheBarsCountFollowsEachPartsWrites(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	chat, rowids := writeHistoryChat(t, s)
	pending, waiting := corev1.MessageStatus_MESSAGE_STATUS_PENDING, corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK
	for _, step := range []struct {
		what  string
		write func(q *coredb.Queries) error
		want  int64
	}{
		{"the send accepted", func(q *coredb.Queries) error {
			return q.MarkPartSent(t.Context(), coredb.MarkPartSentParams{SourceID: sql.NullString{String: "three", Valid: true},
				Sent: corev1.MessageStatus_MESSAGE_STATUS_SENT, Rowid: rowids[3], ChatID: chat, Pending: pending,
				Waiting: waiting})
		}, 3},
		{"another part of three", func(q *coredb.Queries) error {
			m := makeMessage("bob", 2000, "a")
			m.ChatID, m.Part, m.SourceID = chat, "x", sql.NullString{String: "three", Valid: true}
			_, err := q.InsertMessage(t.Context(), m)
			return err
		}, 3},
		{"one of two's parts deleted", func(q *coredb.Queries) error { return q.DeleteMessage(t.Context(), rowids[1]) }, 3},
		{"two's last part deleted", func(q *coredb.Queries) error { return q.DeleteMessage(t.Context(), rowids[2]) }, 2},
		{"one deleted", func(q *coredb.Queries) error { return q.DeleteMessage(t.Context(), rowids[0]) }, 1},
	} {
		var bar []coredb.ListChatBarRow
		if err := s.Write(t.Context(), step.write); err != nil {
			t.Fatal(err)
		}
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			bar, err = q.ListChatBar(t.Context(), coredb.ListChatBarParams{DirectKind: string(database.RoomTypeDM),
				Key: formatInboxKey("chat")})
			return err
		}); err != nil || len(bar) != 1 || bar[0].Loaded != step.want {
			t.Errorf("%s: the bar reads %v (%v); want %d loaded", step.what, bar, err, step.want)
		}
	}
}

// What a chat's stored room features state reaches its row field by field; a level the source does not state, or states
// as unsupported, leaves the field false, and the limit it does not state is 0.
func TestTheChatsRowCapabilitiesAreWhatItsRoomFeaturesState(t *testing.T) {
	t.Parallel()
	const full = event.CapLevelFullySupported
	accepted := map[string]event.CapabilitySupportLevel{"*/*": full}
	rejected := map[string]event.CapabilitySupportLevel{"*/*": event.CapLevelRejected}
	for name, tc := range map[string]struct {
		features event.RoomFeatures
		want     *corev1.ChatCapabilities
	}{
		"nothing stated":      {want: &corev1.ChatCapabilities{}},
		"reply":               {features: event.RoomFeatures{Reply: full}, want: &corev1.ChatCapabilities{Reply: true}},
		"reply in part":       {features: event.RoomFeatures{Reply: event.CapLevelPartialSupport}, want: &corev1.ChatCapabilities{Reply: true}},
		"reply unsupported":   {features: event.RoomFeatures{Reply: event.CapLevelUnsupported}, want: &corev1.ChatCapabilities{}},
		"reply rejected":      {features: event.RoomFeatures{Reply: event.CapLevelRejected}, want: &corev1.ChatCapabilities{}},
		"edit":                {features: event.RoomFeatures{Edit: full}, want: &corev1.ChatCapabilities{Edit: true}},
		"delete for everyone": {features: event.RoomFeatures{Delete: full}, want: &corev1.ChatCapabilities{DeleteForEveryone: true}},
		"delete for me alone": {features: event.RoomFeatures{DeleteForMe: true}, want: &corev1.ChatCapabilities{}},
		"react":               {features: event.RoomFeatures{Reaction: full}, want: &corev1.ChatCapabilities{React: true}},
		"files": {features: event.RoomFeatures{File: event.FileFeatureMap{event.MsgFile: {MimeTypes: accepted}}},
			want: &corev1.ChatCapabilities{Attach: true}},
		"images": {features: event.RoomFeatures{File: event.FileFeatureMap{event.MsgImage: {MimeTypes: accepted}}},
			want: &corev1.ChatCapabilities{Attach: true}},
		"videos": {features: event.RoomFeatures{File: event.FileFeatureMap{event.MsgVideo: {MimeTypes: accepted}}},
			want: &corev1.ChatCapabilities{Attach: true}},
		"audio files alone": {features: event.RoomFeatures{File: event.FileFeatureMap{event.MsgAudio: {MimeTypes: accepted}}},
			want: &corev1.ChatCapabilities{}},
		"files of types it rejects": {features: event.RoomFeatures{File: event.FileFeatureMap{
			event.MsgFile: {MimeTypes: rejected}}}, want: &corev1.ChatCapabilities{}},
		"voice": {features: event.RoomFeatures{File: event.FileFeatureMap{event.CapMsgVoice: {MimeTypes: accepted}}},
			want: &corev1.ChatCapabilities{Voice: true}},
		"text length": {features: event.RoomFeatures{MaxTextLength: 65536}, want: &corev1.ChatCapabilities{MaxTextLength: 65536}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			stored, err := json.Marshal(tc.features)
			if err != nil {
				t.Fatal(err)
			}
			s := coreSQLite.Open(t)
			chat := inboxChat{id: "chat", title: "Team", features: string(stored)}
			if err := s.Write(t.Context(), writeChats(chat)); err != nil {
				t.Fatal(err)
			}
			snapshot, err := receiveNext(observeChat(t, s, "chat"))
			// The features say nothing of posting: a room that states no rules lets a member post.
			want := proto.CloneOf(tc.want)
			want.Send = true
			if rows := snapshot.GetRows(); err != nil || len(rows) != 1 || !proto.Equal(rows[0].GetCapabilities(), want) {
				t.Errorf("got the snapshot %v (%v), want the capabilities %v", snapshot, err, want)
			}
		})
	}
}

// A chat's row says the account may post when it is in the room and its level reaches the one a message needs, and a
// room that states no rules lets a member post, as a direct chat's does.
func TestTheChatsRowSaysWhetherTheAccountCanPost(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		chat inboxChat
		want bool
	}{
		"a room that states no rules":    {chat: inboxChat{}, want: true},
		"a member at the level needed":   {chat: inboxChat{membership: "join", messageLevel: 50, ownLevel: 50}, want: true},
		"a member above the level":       {chat: inboxChat{membership: "join", messageLevel: 50, ownLevel: 100}, want: true},
		"a member below the level":       {chat: inboxChat{membership: "join", messageLevel: 50}, want: false},
		"a member where all may post":    {chat: inboxChat{membership: "join", ownLevel: 50}, want: true},
		"an account that left the room":  {chat: inboxChat{membership: "leave"}, want: false},
		"an account that left at levels": {chat: inboxChat{membership: "leave", ownLevel: 100}, want: false},
		"an account the room banned":     {chat: inboxChat{membership: "ban"}, want: false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := coreSQLite.Open(t)
			tc.chat.id = "chat"
			if err := s.Write(t.Context(), writeChats(tc.chat)); err != nil {
				t.Fatal(err)
			}
			snapshot, err := receiveNext(observeChat(t, s, "chat"))
			if rows := snapshot.GetRows(); err != nil || len(rows) != 1 || rows[0].GetCapabilities().GetSend() != tc.want {
				t.Errorf("got the snapshot %v (%v), want send %t", snapshot, err, tc.want)
			}
			chat, err := s.FindChatID(t.Context(), formatInboxKey("chat"))
			if err != nil {
				t.Fatal(err)
			}
			if rights, err := s.ReadChatPostingRights(t.Context(), chat); err != nil || rights.CanPost() != tc.want {
				t.Errorf("the chat's posting rights are %+v (%v), want may post %t", rights, err, tc.want)
			}
		})
	}
}

// A chat the source stated no features for has none to read, and the limits the source states reach what reads them
// later.
func TestAChatsRoomFeaturesAreReadBackWithTheirLimits(t *testing.T) {
	t.Parallel()
	age := jsontime.S(time.Hour)
	stored, err := json.Marshal(event.RoomFeatures{EditMaxAge: &age, File: event.FileFeatureMap{
		event.MsgFile: {MaxSize: 1 << 30, MimeTypes: map[string]event.CapabilitySupportLevel{"*/*": event.CapLevelFullySupported}}}})
	if err != nil {
		t.Fatal(err)
	}
	s := coreSQLite.Open(t)
	if err := s.Write(t.Context(), writeChats(inboxChat{id: "stated", features: string(stored)}, inboxChat{id: "silent"})); err != nil {
		t.Fatal(err)
	}
	stated, err := s.FindChatID(t.Context(), formatInboxKey("stated"))
	if err != nil {
		t.Fatal(err)
	}
	features, err := s.ReadChatFeatures(t.Context(), stated)
	if err != nil || features.EditMaxAge == nil || *features.EditMaxAge != age || features.File[event.MsgFile].MaxSize != 1<<30 {
		t.Errorf("a chat with stated limits reads back %+v (%v)", features, err)
	}
	silent, err := s.FindChatID(t.Context(), formatInboxKey("silent"))
	if err != nil {
		t.Fatal(err)
	}
	features, err = s.ReadChatFeatures(t.Context(), silent)
	if err != nil || !reflect.DeepEqual(features, &event.RoomFeatures{}) {
		t.Errorf("a chat with no stated features reads back %+v (%v), want none", features, err)
	}
}
