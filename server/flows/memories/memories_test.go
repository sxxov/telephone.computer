package memories_test

import (
	"database/sql"
	"net/http"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/harness/host"
	"telephone.computer/server/harness/openai"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/window"
)

// The test's Space, and its chat, between Aisha and the owner.
const (
	space     = "00000000-0000-4000-8000-0000000000a1"
	aisha, me = "aisha@s.whatsapp.net", "me@s.whatsapp.net"
)

var chat = canon.FormatChatKey("testnet", "linked", "a")

// signIn signs in at url with the dev provider, as the apps do, and returns the client that calls with its session.
func signIn(t *testing.T, url string) *http.Client {
	req, err := host.SignInDev("agent-1")
	if err != nil {
		t.Fatal(err)
	}
	res, err := apiv1connect.NewAuthServiceClient(host.NewClient(""), url).SignIn(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	return host.NewClient(res.GetSessionToken())
}

// signInWithPaidChat signs in at url and puts the chat in a Space the payment bypass pays for, and returns the phone's
// client.
func signInWithPaidChat(t *testing.T, url string) *http.Client {
	phone := signIn(t, url)
	if _, err := apiv1connect.NewSpaceServiceClient(phone, url).Create(t.Context(), &apiv1.SpaceServiceCreateRequest{
		SpaceId: space, Name: "Family", Plan: apiv1.Plan_PLAN_PERSONAL, Chats: &apiv1.Chats{Keys: []string{chat}},
	}); err != nil {
		t.Fatal(err)
	}
	return phone
}

// buildMessage is Aisha's message id saying text at revision: "" for one never edited, as the core sends it, so a
// later revision reads as an edit.
func buildMessage(id, revision, text string) *apiv1.WindowMessage {
	return &apiv1.WindowMessage{Id: id, Revision: revision, Sender: aisha,
		SentAt: timestamppb.New(time.Date(2026, 10, 3, 9, 30, 0, 0, time.UTC)),
		Parts:  []*apiv1.WindowPart{{Text: text}}}
}

// buildUpload is a window of kind of the chat holding messages, as the core keys and sends it, waiting for its run.
func buildUpload(kind apiv1.WindowKind, messages ...*apiv1.WindowMessage) *apiv1.UploadWindowRequest {
	req := &apiv1.UploadWindowRequest{ChatKey: chat, Kind: kind, Messages: messages,
		Participants: []*apiv1.Participant{{Id: aisha, Name: "Aisha"}, {Id: me, Name: "Daniel"}},
		Self:         []string{me}, WaitMs: 10_000}
	req.WindowKey = window.DeriveKey(req.GetChatKey(), req.GetKind(), window.ListSources(req.GetMessages(),
		window.ReadUploaded))
	return req
}

// countLedger counts the rows of control.db's usage ledger.
func countLedger(t *testing.T, control *database.File) int {
	var rows int
	if err := control.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM usage_ledger").Scan(&rows)
	}); err != nil {
		t.Fatal(err)
	}
	return rows
}

// A window uploaded to the server becomes a memory its owner lists, citing its message, until a delete of that message
// takes the memory away. The owner signs in with the dev provider and puts the chat in a Space the payment bypass pays
// for; the window's run asks the model, and each call it makes is one row of the usage ledger. Neither an answer nor
// the log holds the window's text.
func TestAnUploadedWindowBecomesAMemoryUntilItsMessageIsDeleted(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	logger := logging.New(log)
	models := stub.New(t, openai.AnswerMemory(t, "", "Aisha asked Daniel to dinner at Rasa.", nil)...)
	url, control := host.BootMux(t, models, logger)
	phone := signInWithPaidChat(t, url)
	ctx := t.Context()
	windows := apiv1connect.NewChatServiceClient(phone, url)
	memories := apiv1connect.NewMemoryServiceClient(phone, url)

	uploaded, err := windows.UploadWindow(ctx, buildUpload(apiv1.WindowKind_WINDOW_KIND_LIVE,
		buildMessage("m1", "", sink.Sentinel)))
	if err != nil || uploaded.GetSummary().GetMemories() != 1 {
		t.Fatalf("UploadWindow = %v, %v; want its summary of one memory", uploaded, err)
	}
	listed, err := memories.List(ctx, &apiv1.MemoryServiceListRequest{ChatKey: chat, Limit: 10})
	if got := listed.GetMemories(); err != nil || len(got) != 1 || got[0].GetState() != apiv1.MemoryState_MEMORY_STATE_CURRENT ||
		len(got[0].GetSources()) != 1 || got[0].GetSources()[0].GetMessageId() != "m1" {
		t.Fatalf("List = %v, %v; want one current memory citing m1", listed, err)
	}
	if sent, rows := len(stub.ListSent(models)), countLedger(t, control); rows != sent {
		t.Errorf("the usage ledger holds %d rows after a run of %d model calls; want one a call", rows, sent)
	}

	if _, err := windows.DeleteSource(ctx, &apiv1.DeleteSourceRequest{ChatKey: chat,
		MessageIds: []string{"m1"}}); err != nil {
		t.Fatal(err)
	}
	listed, err = memories.List(ctx, &apiv1.MemoryServiceListRequest{ChatKey: chat, Limit: 10})
	if err != nil || len(listed.GetMemories()) != 0 {
		t.Errorf("List after DeleteSource = %v, %v; want no memory", listed, err)
	}
	for _, answer := range []string{uploaded.String(), listed.String()} {
		if form, holds := sink.FindSentinel(answer); holds {
			t.Errorf("an answer holds the window's text, %s: %s", form, answer)
		}
	}
	sink.Clean(t, log, `"msg":"call","procedure":"`+apiv1connect.ChatServiceUploadWindowProcedure+`"`)
}

// A memory's text reaches its owner: List and BySources answer it as the model wrote it, and no log line holds it on
// its way from the tenant file to the answer.
func TestListAndBySourcesAnswerAMemorysText(t *testing.T) {
	t.Parallel()
	log := sink.New(t)
	text := "Aisha asked Daniel to dinner at Rasa. " + sink.Sentinel
	models := stub.New(t, openai.AnswerMemory(t, "", text, nil)...)
	url, _ := host.BootMux(t, models, logging.New(log))
	phone := signInWithPaidChat(t, url)
	ctx := t.Context()
	memories := apiv1connect.NewMemoryServiceClient(phone, url)
	uploaded, err := apiv1connect.NewChatServiceClient(phone, url).UploadWindow(ctx, buildUpload(
		apiv1.WindowKind_WINDOW_KIND_LIVE, buildMessage("m1", "", "Rasa on Friday?")))
	if err != nil || uploaded.GetSummary().GetMemories() != 1 {
		t.Fatalf("UploadWindow made %d memories, %v; want one", uploaded.GetSummary().GetMemories(), err)
	}

	listed, err := memories.List(ctx, &apiv1.MemoryServiceListRequest{ChatKey: chat, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	cited, err := memories.BySources(ctx, &apiv1.BySourcesRequest{ChatKey: chat, MessageIds: []string{"m1"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, answer := range []struct {
		call     string
		memories []*apiv1.Memory
	}{{"List", listed.GetMemories()}, {"BySources", cited.GetMemories()}} {
		if got := answer.memories; len(got) != 1 || got[0].GetContent() != text {
			first := ""
			if len(got) > 0 {
				first = got[0].GetContent()
			}
			t.Errorf("%s answers %d memories, the first holding %d bytes of text; want one holding the model's %d",
				answer.call, len(got), len(first), len(text))
		}
	}
	sink.Clean(t, log, `"msg":"call","procedure":"`+apiv1connect.MemoryServiceListProcedure+`"`,
		`"msg":"call","procedure":"`+apiv1connect.MemoryServiceBySourcesProcedure+`"`)
}
