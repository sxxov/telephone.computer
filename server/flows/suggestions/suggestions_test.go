package suggestions_test

import (
	"database/sql"
	"maps"
	"slices"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/harness/host"
	"telephone.computer/server/harness/openai"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/window"
)

// The test's Space; the WhatsApp group its two members are in; and the group's message that asks something, by the id
// mautrix-whatsapp gives it on every member's account (waid.MakeMessageID: the group, its sender and the id its sender
// chose).
const (
	space    = "00000000-0000-4000-8000-0000000000b1"
	group    = "120363000000000001@g.us"
	question = group + ":100000000000001@lid:3EB0A1B2C3D4E5F6"
)

// member is one of the Space's members: their user id, their copy of the group, and their clients.
type member struct {
	id     string
	chat   string
	spaces apiv1connect.SpaceServiceClient
	chats  apiv1connect.ChatServiceClient
}

// signIn signs subject in at url with the dev provider, as the apps do, and registers their account's copy of the
// group, as their phone does.
func signIn(t *testing.T, url, subject string) member {
	req, err := host.SignInDev(subject)
	if err != nil {
		t.Fatal(err)
	}
	res, err := apiv1connect.NewAuthServiceClient(host.NewClient(""), url).SignIn(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	client := host.NewClient(res.GetSessionToken())
	state, err := apiv1connect.NewStateServiceClient(client, url).GetState(t.Context(), &apiv1.GetStateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	m := member{id: state.GetUserId(), chat: canon.FormatChatKey("whatsapp", subject, group),
		spaces: apiv1connect.NewSpaceServiceClient(client, url), chats: apiv1connect.NewChatServiceClient(client, url)}
	if _, err := m.chats.RegisterChats(t.Context(), &apiv1.RegisterChatsRequest{Chats: []*apiv1.RegisteredChat{{
		ChatKey: m.chat, CanonicalId: canon.FormatCanonicalID("whatsapp", subject, group, true),
	}}}); err != nil {
		t.Fatal(err)
	}
	return m
}

// buildUpload is a live window of the member's copy of the group holding the question from Aisha, saying text, as the
// core keys and sends it, waiting for its run.
func buildUpload(m member, text string) *apiv1.UploadWindowRequest {
	const aisha, me = "100000000000001@lid", "100000000000002@lid"
	req := &apiv1.UploadWindowRequest{ChatKey: m.chat, Kind: apiv1.WindowKind_WINDOW_KIND_LIVE,
		Messages: []*apiv1.WindowMessage{{Id: question, Sender: aisha,
			SentAt: timestamppb.New(time.Date(2026, 12, 5, 9, 30, 0, 0, time.UTC)),
			Parts:  []*apiv1.WindowPart{{Text: text}}}},
		Participants: []*apiv1.Participant{{Id: aisha, Name: "Aisha"}, {Id: me, Name: "Daniel"}},
		Self:         []string{me}, WaitMs: 10_000}
	req.WindowKey = window.DeriveKey(req.GetChatKey(), req.GetKind(), window.ListSources(req.GetMessages(),
		window.ReadUploaded))
	return req
}

// upload uploads the member's window saying text and returns the messages its answer flags.
func upload(t *testing.T, m member, text string) []string {
	res, err := m.chats.UploadWindow(t.Context(), buildUpload(m, text))
	if err != nil {
		t.Fatal(err)
	}
	if form, holds := sink.FindSentinel(res.String()); holds {
		t.Errorf("an answer holds the window's text, %s: %s", form, res)
	}
	return res.GetSummary().GetReplyable()
}

// readKeys returns each member's cache key for the question, from their copy of the group, as a handler reads it.
func readKeys(t *testing.T, control *database.File, members ...member) []suggest.Key {
	var keys []suggest.Key
	if err := control.Read(t.Context(), func(tx *sql.Tx) error {
		for _, m := range members {
			canonical, ok, err := suggest.ReadCanonical(t.Context(), tx, suggest.Chat{Owner: m.id, Key: m.chat})
			if err != nil || !ok {
				t.Fatalf("%s's copy of the group names no target: %v", m.id, err)
			}
			keys = append(keys, suggest.Key{Space: space, Target: suggest.Target{Canonical: canonical,
				Message: question}, Model: openai.ReasoningModel, Prompt: "p"})
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return keys
}

// A group's message has one reply target for every member of the Space. Ana and Ben are in one WhatsApp group on
// their own accounts, so each copy has its own chat key, and each assigns theirs to the Space. Ben's window of the
// question is classified first, as needing no reply, and his answer flags nothing; Ana's then flags it. Her answer
// carries the flag, and so does Ben's next upload of his window, whose run is done: the first flag stands, members'
// classifications union, and control.db holds the flag once. Both copies name one cache key, so options written for
// one member's copy are the other's.
func TestAGroupMessageHasOneReplyTargetForEveryMember(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	models := stub.New(t, append(openai.AnswerNoReply(t, sink.Sentinel),
		openai.AnswerMemory(t, sink.Sentinel, "", nil)...)...)
	url, control := host.BootMux(t, models, logging.New(log))
	ana, ben := signIn(t, url, "ana"), signIn(t, url, "ben")
	joinSpace(t, ana, ben)

	if flagged := upload(t, ben, sink.Sentinel); len(flagged) != 0 {
		t.Fatalf("Ben's answer flags %q before any member's classification did; want nothing", flagged)
	}
	if flagged := upload(t, ana, sink.Sentinel); !slices.Equal(flagged, []string{question}) {
		t.Errorf("Ana's answer flags %q; want the question", flagged)
	}
	if flagged := upload(t, ben, sink.Sentinel); !slices.Equal(flagged, []string{question}) {
		t.Errorf("Ben's next answer flags %q; want the question Ana's window flagged", flagged)
	}
	var flags int
	if err := control.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM replyable").Scan(&flags)
	}); err != nil {
		t.Fatal(err)
	}
	if flags != 1 {
		t.Errorf("control.db holds %d flags; want the question's one", flags)
	}

	keys := readKeys(t, control, ana, ben)
	if keys[0] != keys[1] {
		t.Fatalf("Ana's copy keys %v and Ben's %v; want one key", keys[0], keys[1])
	}
	putOption(t, control, ana.id, keys[0])
	if err := control.Read(t.Context(), func(tx *sql.Tx) error {
		options, ok, err := suggest.Find(t.Context(), tx, ben.id, keys[1])
		if err == nil && (!ok || len(options) != 1) {
			t.Errorf("Ben's copy finds %v, %v; want the option written for Ana's", options, ok)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	sink.Clean(t, log, `"msg":"call","procedure":"`+apiv1connect.ChatServiceUploadWindowProcedure+`"`)
}

// joinSpace has owner make the Space, a Team the payment bypass pays for, with their copy of the group, and other join
// it by its link and assign theirs.
func joinSpace(t *testing.T, owner, other member) {
	ctx := t.Context()
	if _, err := owner.spaces.Create(ctx, &apiv1.SpaceServiceCreateRequest{SpaceId: space, Name: "Family",
		Plan: apiv1.Plan_PLAN_TEAM, Chats: &apiv1.Chats{Keys: []string{owner.chat}}}); err != nil {
		t.Fatal(err)
	}
	link, err := owner.spaces.CreateLink(ctx, &apiv1.CreateLinkRequest{SpaceId: space})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := other.spaces.RequestToJoin(ctx,
		&apiv1.SpaceServiceRequestToJoinRequest{Token: link.GetToken()}); err != nil {
		t.Fatal(err)
	}
	if _, err := owner.spaces.AcceptJoinRequest(ctx,
		&apiv1.AcceptJoinRequestRequest{SpaceId: space, UserId: other.id}); err != nil {
		t.Fatal(err)
	}
	if _, err := other.spaces.Assign(ctx, &apiv1.SpaceServiceAssignRequest{SpaceId: space,
		Chats: &apiv1.Chats{Keys: []string{other.chat}}}); err != nil {
		t.Fatal(err)
	}
}

// putOption writes one option for k as actor, as a generation that read the epochs as they stand would.
func putOption(t *testing.T, control *database.File, actor string, k suggest.Key) {
	if err := control.Write(t.Context(), func(tx *sql.Tx) error {
		epochs, err := suggest.ReadEpochs(t.Context(), tx, k.Target, nil)
		if err != nil {
			return err
		}
		wrote, err := suggest.Put(t.Context(), tx, actor, suggest.Entry{Key: k, Generation: time.UnixMilli(1),
			Epochs: epochs, Options: []suggest.Option{{Text: "Saturday works"}}}, time.UnixMilli(2))
		if err == nil && !wrote {
			t.Error("the option was not written")
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

// countRings counts the doorbells waiting for each member's devices, by member.
func countRings(t *testing.T, control *database.File, members ...member) map[string]int {
	rung := map[string]int{}
	if err := control.Read(t.Context(), func(tx *sql.Tx) error {
		for _, m := range members {
			var n int
			if err := tx.QueryRowContext(t.Context(), "SELECT count(*) FROM deferred AS d JOIN devices AS v "+
				"ON d.key = v.id || '/' WHERE d.kind = 'doorbell' AND v.user_id = ?", m.id).Scan(&n); err != nil {
				return err
			}
			rung[m.id] = n
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return rung
}

// Ben unassigning his copy of the group from the Space takes the options that came from it away at once: the next
// Find of Ana's misses, no row is left, and each member's device is rung once, so both phones ask again and drop them.
// The devices' push registrations and the option are written into control.db, since no handler proves a token without
// a gateway or serves the cache yet; the doorbells waiting from joining are taken as sent.
func TestAnUnassignRingsEachMembersDevicesOnce(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	url, control := host.BootMux(t, stub.New(t), logging.New(log))
	ana, ben := signIn(t, url, "ana"), signIn(t, url, "ben")
	joinSpace(t, ana, ben)
	if err := control.Write(t.Context(), func(tx *sql.Tx) error {
		if err := suggest.MarkReplyable(t.Context(), tx, suggest.Chat{Owner: ana.id, Key: ana.chat},
			[]string{question}); err != nil {
			return err
		}
		_, err := tx.ExecContext(t.Context(), "INSERT INTO push_registrations (device_id, gateway, token) "+
			"SELECT id, 'fcm', 'token-' || user_id FROM devices")
		return err
	}); err != nil {
		t.Fatal(err)
	}
	k := readKeys(t, control, ana)[0]
	memory := suggest.Dependency{Chat: suggest.Chat{Owner: ben.id, Key: ben.chat}, Memory: "ben-picnic"}
	if err := control.Write(t.Context(), func(tx *sql.Tx) error {
		epochs, err := suggest.ReadEpochs(t.Context(), tx, k.Target, map[string][]string{ben.id: {ben.chat}})
		if err != nil {
			return err
		}
		wrote, err := suggest.Put(t.Context(), tx, ana.id, suggest.Entry{Key: k, Generation: time.UnixMilli(1),
			Epochs: epochs, Dependencies: []suggest.Dependency{memory},
			Options: []suggest.Option{{Text: "Saturday works", Memories: []suggest.Dependency{memory}}}},
			time.UnixMilli(2))
		if err == nil && !wrote {
			t.Error("the option from ben's chat was not written")
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(t.Context(), "DELETE FROM deferred WHERE kind = 'doorbell'")
		return err
	}); err != nil {
		t.Fatal(err)
	}

	if _, err := ben.spaces.Unassign(t.Context(), &apiv1.SpaceServiceUnassignRequest{SpaceId: space,
		Chats: &apiv1.Chats{Keys: []string{ben.chat}}}); err != nil {
		t.Fatal(err)
	}
	if got, want := countRings(t, control, ana, ben), map[string]int{ana.id: 1, ben.id: 1}; !maps.Equal(got, want) {
		t.Errorf("the unassign left doorbells %v; want one for each member's device: %v", got, want)
	}
	var rows int
	if err := control.Read(t.Context(), func(tx *sql.Tx) error {
		_, found, err := suggest.Find(t.Context(), tx, ana.id, k)
		if found {
			t.Error("Ana still finds the option from Ben's unassigned chat")
		}
		if err != nil {
			return err
		}
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM suggestion_cache").Scan(&rows)
	}); err != nil {
		t.Fatal(err)
	}
	if rows != 0 {
		t.Errorf("control.db keeps %d cache rows; want the option from Ben's chat deleted", rows)
	}
}
