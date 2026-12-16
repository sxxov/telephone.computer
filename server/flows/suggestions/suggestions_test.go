package suggestions_test

import (
	"database/sql"
	"slices"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/harness/handler"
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
	"telephone.computer/shared/sensitive"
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
	id       string
	chat     string
	spaces   apiv1connect.SpaceServiceClient
	chats    apiv1connect.ChatServiceClient
	memories apiv1connect.MemoryServiceClient
	replies  apiv1connect.SuggestionServiceClient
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
		spaces: apiv1connect.NewSpaceServiceClient(client, url), chats: apiv1connect.NewChatServiceClient(client, url),
		memories: apiv1connect.NewMemoryServiceClient(client, url),
		replies:  apiv1connect.NewSuggestionServiceClient(client, url)}
	if _, err := m.chats.RegisterChats(t.Context(), &apiv1.RegisterChatsRequest{Chats: []*apiv1.RegisteredChat{{
		ChatKey: m.chat, CanonicalId: canon.FormatCanonicalID("whatsapp", subject, group, true),
	}}}); err != nil {
		t.Fatal(err)
	}
	return m
}

// The people in the group: Aisha, who asks the question, and the member, whose own sender id it is on every account.
const aisha, me = "100000000000001@lid", "100000000000002@lid"

// buildMessage is the group's message id from sender, saying text, sent minutes after 9:00 on the day of the question.
func buildMessage(id, sender, text string, minutes int) *apiv1.WindowMessage {
	return &apiv1.WindowMessage{Id: id, Sender: sender,
		SentAt: timestamppb.New(time.Date(2026, 12, 5, 9, minutes, 0, 0, time.UTC)),
		Parts:  []*apiv1.WindowPart{{Text: text}}}
}

// buildWindow is a window of kind of the member's copy of the group holding messages, as the core keys and sends it,
// waiting for its run.
func buildWindow(m member, kind apiv1.WindowKind, messages ...*apiv1.WindowMessage) *apiv1.UploadWindowRequest {
	req := &apiv1.UploadWindowRequest{ChatKey: m.chat, Kind: kind, Messages: messages,
		Participants: []*apiv1.Participant{{Id: aisha, Name: "Aisha"}, {Id: me, Name: "Daniel"}},
		Self:         []string{me}, WaitMs: 10_000}
	req.WindowKey = window.DeriveKey(req.GetChatKey(), req.GetKind(), window.ListSources(req.GetMessages(),
		window.ReadUploaded))
	return req
}

// buildUpload is a live window of the member's copy of the group holding the question from Aisha, saying text.
func buildUpload(m member, text string) *apiv1.UploadWindowRequest {
	return buildWindow(m, apiv1.WindowKind_WINDOW_KIND_LIVE, buildMessage(question, aisha, text, 30))
}

// upload uploads the member's window saying text and returns the messages its answer flags.
func upload(t *testing.T, m member, text string) []string {
	return uploadWindow(t, m, buildUpload(m, text))
}

// uploadWindow uploads req as the member and returns the messages its answer flags.
func uploadWindow(t *testing.T, m member, req *apiv1.UploadWindowRequest) []string {
	res, err := m.chats.UploadWindow(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	if form, holds := sink.FindSentinel(res.String()); holds {
		t.Errorf("an answer holds the window's text, %s", form)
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
	putOption(t, control, ana, keys[0])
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

// putOption writes one option for k as m, asked from m's copy of the group, as a generation that read the epochs as
// they stand would.
func putOption(t *testing.T, control *database.File, m member, k suggest.Key) {
	asked := suggest.Chat{Owner: m.id, Key: m.chat}
	if err := control.Write(t.Context(), func(tx *sql.Tx) error {
		epochs, err := suggest.ReadEpochs(t.Context(), tx, k.Target, map[string][]string{m.id: {m.chat}})
		if err != nil {
			return err
		}
		wrote, err := suggest.Put(t.Context(), tx, m.id, suggest.Entry{Key: k, TargetChat: asked,
			Generation: time.UnixMilli(1), Epochs: epochs, Options: []suggest.Option{{Text: sensitive.NewText("Saturday works")}}},
			time.UnixMilli(2))
		if err == nil && !wrote {
			t.Error("the option was not written")
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

// Ben unassigning his copy of the group from the Space takes the options that came from it away at once: Ana's
// option, which cites his memory, is deleted, her Get answers none, and each member's device is rung once, so both
// phones ask again and drop it. The devices' push registrations are written into control.db, since no handler proves a
// token without a gateway; the doorbells waiting from joining are taken as sent.
func TestAnUnassignRingsEachMembersDevicesOnce(t *testing.T) {
	t.Parallel()
	r := startRoom(t, false, openai.AnswerReplyOptions(t, query, saturday))
	if texts, _, err := generate(t.Context(), r.ana); err != nil || len(texts) != 1 {
		t.Fatalf("Ana's Generate answers %d options, %v; want the model's one", len(texts), err)
	}
	if err := r.control.Write(t.Context(), func(tx *sql.Tx) error {
		for _, m := range []member{r.ana, r.ben} {
			if err := handler.RegisterDevices(t.Context(), tx, m.id, apiv1.PushGateway_PUSH_GATEWAY_FCM); err != nil {
				return err
			}
		}
		return handler.DropRings(t.Context(), tx)
	}); err != nil {
		t.Fatal(err)
	}

	unassignBens(t, r)
	for _, m := range []member{r.ana, r.ben} {
		if n, err := handler.CountRings(t.Context(), r.control, m.id); err != nil || n != 1 {
			t.Errorf("the unassign left %s's device %d doorbells, %v; want one", m.id, n, err)
		}
	}
	if _, texts := readFlagged(t, r.ana); len(texts) != 0 {
		t.Errorf("Ana's Get answers %d options after Ben's unassign; want none", len(texts))
	}
	if rows, err := handler.CountCacheRows(t.Context(), r.control); err != nil || rows != 0 {
		t.Errorf("control.db keeps %d cache rows, %v; want the option from Ben's chat deleted", rows, err)
	}
	sink.Clean(t, r.log, calledGenerate)
}
