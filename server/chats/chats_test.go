package chats_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/chats"
	"telephone.computer/server/config"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/llm"
	"telephone.computer/server/replica"
	"telephone.computer/server/spaces"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/killer"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/window"
)

const (
	luna       = "gpt-6-luna"
	embedModel = "text-embedding-3-small"
	user       = "00000000-0000-4000-8000-000000000001"
	space      = "00000000-0000-4000-8000-00000000000a"
	aisha, me  = "aisha@s.whatsapp.net", "me@s.whatsapp.net"
)

var chat = canon.FormatChatKey("testnet", "linked", "a")

// The model's answer to the test window's replyability: its one message needs a reply.
const replyable = `{"targets":[{"id":"s1","replyable":true}]}`

// answerOneMemory returns what the model is asked, once, for the test window: makes' calls for one memory of its one
// message.
func answerOneMemory(t testing.TB) []stub.Exchange {
	return answerMemory(t, "", "Aisha asked Daniel to dinner at Rasa.", nil)
}

// answerMemory returns what the model is asked, once, for a window whose messages say said: the query's embedding, an
// extraction that writes one memory, content, of the window's first message, superseding the prior memories the
// extraction was shown under the refs supersedes, that memory's embedding, and the replyability. With content "", the
// extraction writes no memory, and nothing is embedded for it. The extraction is told apart from another window's by
// holding said, and passes check too unless it is nil; the other calls are alike for every window, and take any
// window's.
func answerMemory(t testing.TB, said, content string, check func(body []byte) error, supersedes ...string,
) []stub.Exchange {
	memories := []any{}
	if content != "" {
		memories = append(memories, map[string]any{
			"content": content, "sourceRefIds": []string{"s1"}, "speakerRef": "p1", "subjectRef": nil,
			"supersedesIds": append([]string{}, supersedes...), "calendar": []any{},
		})
	}
	answer, err := json.Marshal(map[string]any{"memories": memories})
	if err != nil {
		t.Fatal(err)
	}
	other := func(_ http.Header, body []byte) error {
		if bytes.Contains(body, []byte("sourceRefIds")) {
			return errors.New("an extraction")
		}
		return nil
	}
	extraction := func(_ http.Header, body []byte) error {
		if !bytes.Contains(body, []byte("sourceRefIds")) || !bytes.Contains(body, []byte(said)) {
			return errors.New("another task, or another window's extraction")
		}
		if check != nil {
			return check(body)
		}
		return nil
	}
	vector := stub.AnswerOpenAIEmbeddings(t, embedModel, 1, llm.EmbedDims)
	exchanges := []stub.Exchange{
		stub.Expect(http.MethodPost, stub.OpenAIEmbeddingsURL, other, vector),
		stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, extraction, stub.AnswerOpenAI(t, luna, string(answer))),
	}
	if content != "" {
		exchanges = append(exchanges, stub.Expect(http.MethodPost, stub.OpenAIEmbeddingsURL, other, vector))
	}
	return append(exchanges,
		stub.Expect(http.MethodPost, stub.OpenAIResponsesURL, other, stub.AnswerOpenAI(t, luna, replyable)))
}

// upload is the test window of text from Aisha to the owner, as the device keys it, waiting wait.
func upload(text string, wait time.Duration, ids ...string) apiv1server.UploadWindowRequest {
	if len(ids) == 0 {
		ids = []string{"m1"}
	}
	req := apiv1server.UploadWindowRequest{ChatKey: chat, Kind: apiv1.WindowKind_WINDOW_KIND_LIVE,
		Participants: []apiv1server.Participant{
			{Id: aisha, Name: sensitive.NewText("Aisha")}, {Id: me, Name: sensitive.NewText("Daniel")},
		},
		Self: []string{me}, WaitMs: uint32(wait / time.Millisecond)}
	for i, id := range ids {
		req.Messages = append(req.Messages, apiv1server.WindowMessage{Id: id, Sender: aisha,
			SentAt: time.Date(2026, 10, 3, 9, 30+i, 0, 0, time.UTC),
			Parts:  []apiv1server.WindowPart{{Text: sensitive.NewText(text)}}})
	}
	req.WindowKey = chats.DeriveKey(req)
	return req
}

// host is the server's data directory as a test boots it, and its replica in the directory bucket.
type host struct {
	dir     string
	control *database.File
	tenants *store.Tenants
	copies  *replica.Replica
	booted  time.Time
}

// boot opens the data directory dir as the server does (store.Open), with its replica in bucket, closing control.db
// when t ends.
func boot(t testing.TB, dir, bucket string) *host {
	booted := time.Now()
	data, err := store.Open(context.Background(), dir, booted, func(context.Context, string) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := data.Close(); err != nil {
			t.Error(err)
		}
	})
	copies := replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard))
	return &host{dir: dir, control: data.Control, tenants: data.Tenants, copies: copies, booted: booted}
}

// land runs a pass of each set, so the bucket holds every change made so far.
func (h *host) land(t testing.TB) {
	if err := h.copies.Sync(context.Background()); err != nil {
		t.Fatal(err)
	}
}

// serve is ChatService over h, booted when h was, asking the model through client and logging to log.
func (h *host) serve(client *http.Client, log *sink.Writer) *chats.Service {
	models := llm.New(client, sensitive.NewSecret("key"), func(context.Context, llm.Usage) {})
	return chats.New(h.control, h.tenants, h.booted, models, h.copies, logging.New(log))
}

// signIn signs the test user in on a new device, with chat assigned to a paid Personal Space of theirs, and returns
// the context an upload of theirs runs in once the gate admits it.
func (h *host) signIn(t testing.TB) context.Context {
	upload, token := h.uploadDevice(t)
	ctx := context.Background()
	admitted, err := endpoint.Admit(ctx, h.control, apiv1connect.SpaceServiceCreateProcedure, token)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := spaces.New(h.control, func(context.Context) error { return nil }, true).Create(admitted,
		apiv1server.SpaceServiceCreateRequest{SpaceId: space, Name: "Family", Plan: apiv1.Plan_PLAN_PERSONAL,
			Chats: apiv1server.Chats{Keys: []string{chat}}}); err != nil {
		t.Fatal(err)
	}
	return upload
}

// uploadDevice signs in on another device and admits its UploadWindow call through the session gate.
func (h *host) uploadDevice(t testing.TB) (context.Context, string) {
	ctx := context.Background()
	token, _, err := disk.SignIn(ctx, h.control, user, apiv1.Provider_PROVIDER_DEV)
	if err != nil {
		t.Fatal(err)
	}
	admitted, err := endpoint.Admit(ctx, h.control, apiv1connect.ChatServiceUploadWindowProcedure, token)
	if err != nil {
		t.Fatal(err)
	}
	return admitted, token
}

// recordUsage records messages the test Space funded this period, as windows before did.
func (h *host) recordUsage(t testing.TB, messages int64) {
	ctx := context.Background()
	if err := h.control.Write(ctx, func(tx *sql.Tx) error {
		return controldb.New(tx).CountSpaceUsage(ctx, controldb.CountSpaceUsageParams{SpaceID: space,
			Period: findPeriodStart(), Messages: messages})
	}); err != nil {
		t.Fatal(err)
	}
}

// findPeriodStart finds when the usage period now holds in began, in Unix milliseconds.
func findPeriodStart() int64 {
	start, _ := chats.FindAdmitPeriod(time.Now())
	return start.UnixMilli()
}

// readUsage reads the messages the test Space funded this period.
func (h *host) readUsage(t testing.TB) int64 {
	var used int64
	if err := h.control.Read(context.Background(), func(tx *sql.Tx) (err error) {
		used, err = controldb.New(tx).ReadSpaceUsage(context.Background(), controldb.ReadSpaceUsageParams{SpaceID: space,
			Period: findPeriodStart()})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return used
}

// isCommitted reports whether control.db holds the test window's effects as applied.
func (h *host) isCommitted(t testing.TB) bool {
	var at int64
	if err := h.control.Read(context.Background(), func(tx *sql.Tx) (err error) {
		at, err = controldb.New(tx).ReadWindowCommitted(context.Background(), controldb.ReadWindowCommittedParams{
			UserID: user, WindowKey: chats.DeriveKey(upload("", 0))})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return at > 0
}

// checkSummarised fails t unless res is the test window's: one memory, its message replyable, with the receipt or not.
func checkSummarised(t testing.TB, res *apiv1.UploadWindowResponse, err error, receipt bool) {
	if err != nil || res.GetSummary().GetMemories() != 1 || len(res.GetSummary().GetReplyable()) != 1 ||
		res.GetSummary().GetReplyable()[0] != "m1" || (res.GetReceipt() != nil) != receipt ||
		(!receipt && res.GetPending().GetRetryAfterMs() < apiv1.WindowPending_RetryAfterMsGte) {
		t.Errorf("UploadWindow = %v, %v; want one memory, m1 replyable, and the receipt %v (else a retry the schema allows)",
			res, err, receipt)
	}
}

// Uploads of one window, racing from two devices or after its receipt, ask the model once and count its message once,
// and racers reserve it once, so the Space's last message admits both; the receipt is given only once the bucket holds
// the window, and until then the summary comes with a retry. The model answers once every upload is waiting, so racers
// overlap.
func TestUploadsOfOneWindowMakeItOnce(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		racing int
		used   int64
	}{
		"one upload, then another":                        {racing: 1},
		"two devices racing, then another":                {racing: 2},
		"two devices racing for the Space's last message": {racing: 2, used: apiv1.Plan_PLAN_PERSONAL.MonthlyMemorisedMessages() - 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				h := boot(t, t.TempDir(), t.TempDir())
				first := h.signIn(t)
				devices := []context.Context{first}
				if tc.racing == 2 {
					second, _ := h.uploadDevice(t)
					devices = append(devices, second)
				}
				h.recordUsage(t, tc.used)
				open := make(chan struct{})
				s := h.serve(&http.Client{Transport: late{stub.New(t, answerOneMemory(t)...).Transport, open, nil}}, log)
				var uploads sync.WaitGroup
				for _, ctx := range devices {
					uploads.Go(func() {
						res, err := s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", window.WaitMax))
						checkSummarised(t, res, err, false)
					})
				}
				synctest.Wait() // every upload is admitted or joined, and waits
				close(open)
				uploads.Wait()
				h.land(t)
				res, err := s.UploadWindow(first, upload("Dinner at Rasa at 7?", 0))
				checkSummarised(t, res, err, true)
				if used := h.readUsage(t); used != tc.used+1 {
					t.Errorf("the Space funded %d messages, want the window's one more than %d", used, tc.used)
				}
			})
		})
	}
}

// late is a network that holds each request whose body held matches (every request, when held is nil) until open is
// closed, and passes every other request on to next at once.
type late struct {
	next http.RoundTripper
	open <-chan struct{}
	held func(body []byte) bool
}

func (l late) RoundTrip(req *http.Request) (*http.Response, error) {
	if l.held == nil {
		<-l.open
		return l.next.RoundTrip(req)
	}
	body, err := io.ReadAll(req.Body)
	if err != nil {
		return nil, err
	}
	req.Body = io.NopCloser(bytes.NewReader(body))
	if l.held(body) {
		<-l.open
	}
	return l.next.RoundTrip(req)
}

// An upload that waits for nothing is answered pending at once, never under a second, and its run goes on without it.
func TestAnUploadThatDoesNotWaitIsPending(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, answerOneMemory(t)...), log)
		res, err := s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", 0))
		if err != nil || res.GetPending().GetRetryAfterMs() < apiv1.WindowPending_RetryAfterMsGte || res.GetSummary() != nil {
			t.Errorf("UploadWindow = %v, %v; want pending, a retry the schema allows, and no summary yet", res, err)
		}
		synctest.Wait()
		h.land(t)
		res, err = s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", 0))
		checkSummarised(t, res, err, true)
	})
}

// A window past what its funding Space has left this period is refused before any model call, with a Retry-After of
// when the period resets; and one past the bytes the server holds in memory at once, with a short one.
func TestAdmissionRefusesWithWhenToRetry(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		used   int64
		change func(*apiv1server.UploadWindowRequest)
		code   connect.Code
		why    error
		after  string
	}{
		// the bubble's clock is at 2000-01-01, so the period resets 31 days on
		"past the quota": {
			used: apiv1.Plan_PLAN_PERSONAL.MonthlyMemorisedMessages() - 1,
			code: connect.CodeResourceExhausted, why: chats.ErrQuota, after: "2678400",
		},
		"past the byte budget": {change: func(req *apiv1server.UploadWindowRequest) {
			req.Messages[1].Parts[0].Media = apiv1server.WindowMedia{Type: "image/png",
				Data: sensitive.NewMedia(make([]byte, 3*window.MediaBytesMax+1))}
		}, code: connect.CodeResourceExhausted, why: chats.ErrBusy, after: "5"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				h := boot(t, t.TempDir(), t.TempDir())
				ctx := h.signIn(t)
				h.recordUsage(t, tc.used)
				s := h.serve(stub.New(t), log)
				req := upload("Dinner at Rasa at 7?", window.WaitMax, "m1", "m2")
				if tc.change != nil {
					tc.change(&req)
				}
				_, err := s.UploadWindow(ctx, req)
				var refused *connect.Error
				if !errors.As(err, &refused) || refused.Code() != tc.code || !errors.Is(err, tc.why) ||
					refused.Meta().Get("Retry-After") != tc.after {
					t.Errorf("UploadWindow = %v; want %v, %v, Retry-After %q", err, tc.code, tc.why, tc.after)
				}
			})
		})
	}
}

// A window the model's spend limit stops is kept on the device, with C143's retry, and neither the answer nor the log
// holds its text, which the provider's error echoes.
func TestASpendLimitKeepsTheWindow(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, stub.Expect(http.MethodPost, stub.OpenAIEmbeddingsURL,
			func(http.Header, []byte) error { return nil },
			stub.AnswerOpenAIWithJSON(t, http.StatusTooManyRequests, map[string]any{"error": map[string]any{
				"code": "insufficient_quota", "message": sink.Sentinel}}))), log)
		res, err := s.UploadWindow(ctx, upload(sink.Sentinel, window.WaitMax))
		if form, holds := sink.FindSentinel(res.String()); err != nil || holds ||
			time.Duration(res.GetPending().GetRetryAfterMs())*time.Millisecond != chats.SpendRetry || res.GetSummary() != nil {
			t.Errorf("UploadWindow = %v, %v, holding the content %s; want pending for %v, without it", res, err, form,
				chats.SpendRetry)
		}
		if used := h.readUsage(t); used != 0 {
			t.Errorf("the Space funded %d messages, want none", used)
		}
		sink.Clean(t, log, sink.FormatLine(slog.LevelWarn, chats.WaitsForSpend)+`,"err"`)
	})
}

// A restart between the tenant and the control transactions loses nothing and counts nothing twice: the next upload
// applies the window's effects from its receipt, without asking the model. The child dies while control.db's write
// lock is held elsewhere, once the control transaction has given up on it after the tenant one committed. A later
// restart gives the receipt once each file has had a pass since its boot.
func TestARestartBetweenTheTwoTransactionsAppliesTheReceipt(t *testing.T) {
	t.Parallel()
	dir, bucket := t.TempDir(), t.TempDir()
	killer.Crash(t, dir, func(t testing.TB, dir string) {
		h := boot(t, dir, t.TempDir())
		ctx := h.signIn(t)
		locked, err := sql.Open("sqlite", filepath.Join(dir, store.ControlFile))
		if err != nil {
			t.Fatal(err)
		}
		lock, err := locked.Conn(ctx)
		if err == nil {
			_, err = lock.ExecContext(ctx, "BEGIN IMMEDIATE")
		}
		if err != nil {
			t.Fatal(err)
		}
		log := sink.New(t)
		s := h.serve(stub.New(t, answerOneMemory(t)...), log)
		if _, err := s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", 0)); err != nil {
			t.Fatal(err)
		}
		<-log.Watch(sink.FormatLine(slog.LevelError, chats.NotProcessed) + `,"err_class"`)
	})
	h := boot(t, dir, bucket)
	ctx := h.signIn(t)
	if !h.hasReceipt(t) || h.isCommitted(t) {
		t.Fatal("the child did not die between the tenant transaction and the control one")
	}
	s := h.serve(stub.New(t), sink.New(t))
	res, err := s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", window.WaitMax))
	checkSummarised(t, res, err, false)
	h.land(t)
	res, err = s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", 0))
	checkSummarised(t, res, err, true)
	if used := h.readUsage(t); used != 1 {
		t.Errorf("the Space funded %d messages, want the window's one", used)
	}

	h.booted = time.Now().Add(time.Millisecond) // the next boot, after every commit
	h.copies = replica.New(config.Replica{Dir: bucket}, dir, logging.New(io.Discard))
	again := h.serve(stub.New(t), sink.New(t))
	res, err = again.UploadWindow(ctx, upload("Dinner at Rasa at 7?", window.WaitMax))
	checkSummarised(t, res, err, false)
	h.land(t)
	res, err = again.UploadWindow(ctx, upload("Dinner at Rasa at 7?", 0))
	checkSummarised(t, res, err, true)
}

// hasReceipt says whether the test user's tenant file holds the test window's receipt.
func (h *host) hasReceipt(t testing.TB) bool {
	ctx := context.Background()
	f, release, err := h.tenants.Open(ctx, user)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := release(); err != nil {
			t.Error(err)
		}
	}()
	err = f.Read(ctx, func(tx *sql.Tx) error {
		_, err := tenantdb.New(tx).ReadReceipt(ctx, chats.DeriveKey(upload("", 0)))
		return err
	})
	if errors.Is(err, sql.ErrNoRows) {
		return false
	} else if err != nil {
		t.Fatal(err)
	}
	return true
}

// A restore whose tenant copy is older than control.db's makes the window again, from the model, and counts it once:
// control.db's committed_windows remembers it was counted.
func TestARestoreOfAnOlderTenantFileMakesTheWindowAgain(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		bucket := t.TempDir()
		h := boot(t, t.TempDir(), bucket)
		ctx := h.signIn(t)
		h.hasReceipt(t) // the tenant file, made before any window
		h.land(t)
		copied := filepath.Join(bucket, filepath.FromSlash(replica.FormatTenantKey(user)))
		older, err := os.ReadFile(copied)
		if err != nil {
			t.Fatal(err)
		}
		s := h.serve(stub.New(t, answerOneMemory(t)...), log)
		res, err := s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", window.WaitMax))
		checkSummarised(t, res, err, false)
		h.land(t)

		// the host is lost, and the bucket's tenant copy is one from before the window, beside control.db's after it
		if err := os.WriteFile(copied, older, 0o600); err != nil {
			t.Fatal(err)
		}
		restored := t.TempDir()
		if _, err := replica.New(config.Replica{Dir: bucket}, restored, logging.New(io.Discard)).Restore(ctx); err != nil {
			t.Fatal(err)
		}
		h = boot(t, restored, bucket)
		ctx = h.signIn(t)
		if !h.isCommitted(t) || h.hasReceipt(t) {
			t.Fatal("the restore did not bring back control.db with the window and the tenant file without it")
		}
		s = h.serve(stub.New(t, answerOneMemory(t)...), log)
		res, err = s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", window.WaitMax))
		checkSummarised(t, res, err, false)
		h.land(t)
		res, err = s.UploadWindow(ctx, upload("Dinner at Rasa at 7?", 0))
		checkSummarised(t, res, err, true)
		if used := h.readUsage(t); used != 1 {
			t.Errorf("the Space funded %d messages, want the window's one, counted once", used)
		}
	})
}
