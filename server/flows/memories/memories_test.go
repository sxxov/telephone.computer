package memories_test

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/billing"
	"telephone.computer/server/chats"
	"telephone.computer/server/config"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/host"
	"telephone.computer/server/harness/openai"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/llm"
	"telephone.computer/server/push"
	"telephone.computer/server/replica"
	"telephone.computer/server/services"
	"telephone.computer/server/store"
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

// The test's Space, and its chat.
const space = "00000000-0000-4000-8000-0000000000a1"

var chat = canon.FormatChatKey("testnet", "linked", "a")

// serve boots the server's mux as server.Run builds it, over a new data directory replicated to a directory bucket,
// offering the dev provider and the payment bypass, with its model gateway sending through models and recording to
// the usage ledger. It returns the server's URL and its control.db, which the test closes when it ends.
//
// The binary's gateway reaches OpenAI itself, so this builds the mux (services.BuildMux) rather than booting
// server.Run, to hand the gateway the stub.
func serve(t *testing.T, models *http.Client, logger *slog.Logger) (url string, control *database.File) {
	dir := t.TempDir()
	boot := time.Now()
	data, err := store.Open(t.Context(), dir, boot, func(context.Context, string) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := data.Close(); err != nil {
			t.Error(err)
		}
	})
	copies := replica.New(config.Replica{Dir: t.TempDir()}, dir, logger)
	gateway := llm.New(models, sensitive.NewSecret(sink.Sentinel), chats.NewLedger(data.Control, logger))
	windows := chats.New(data.Control, data.Tenants, boot, gateway, copies, logger)
	cfg := config.Config{PublicURL: "https://server.test", PaymentBypass: true,
		Identity: config.Identity{DevKey: sensitive.NewSecret(host.DevKey)}}
	tokens := oidc.New(cfg.Identity, time.Time{}, nil, logger)
	bills := billing.New(config.StoreBilling{}, data.Control, tokens, nil, nil, logger)
	ts := endpoint.Serve(services.BuildMux(data.Control, tokens, bills, windows, copies.AwaitLanded, cfg,
		push.Gateways{}, logger), logger)
	t.Cleanup(ts.Close)
	return ts.URL, data.Control
}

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

// buildUpload is a live window of the chat holding one message, m1, from Aisha to the owner, saying text, as the core
// keys and sends it, waiting for its run.
func buildUpload(text string) *apiv1.UploadWindowRequest {
	const aisha, me = "aisha@s.whatsapp.net", "me@s.whatsapp.net"
	req := &apiv1.UploadWindowRequest{ChatKey: chat, Kind: apiv1.WindowKind_WINDOW_KIND_LIVE,
		Messages: []*apiv1.WindowMessage{{Id: "m1", Sender: aisha,
			SentAt: timestamppb.New(time.Date(2026, 10, 3, 9, 30, 0, 0, time.UTC)),
			Parts:  []*apiv1.WindowPart{{Text: text}}}},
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
	url, control := serve(t, models, logger)
	phone := signIn(t, url)
	ctx := t.Context()
	if _, err := apiv1connect.NewSpaceServiceClient(phone, url).Create(ctx, &apiv1.SpaceServiceCreateRequest{
		SpaceId: space, Name: "Family", Plan: apiv1.Plan_PLAN_PERSONAL, Chats: &apiv1.Chats{Keys: []string{chat}},
	}); err != nil {
		t.Fatal(err)
	}
	windows := apiv1connect.NewChatServiceClient(phone, url)
	memories := apiv1connect.NewMemoryServiceClient(phone, url)

	uploaded, err := windows.UploadWindow(ctx, buildUpload(sink.Sentinel))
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
