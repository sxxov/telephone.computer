package chats

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/harness/openai"
	"telephone.computer/server/store"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/canon"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/window"
)

// The test chat's message m1 as a cache target: signIn registers the chat as its own canonical chat. elsewhere is
// another chat of the test user's, whose memories a row for m1 may come from alone.
var (
	target    = suggest.Target{Canonical: chat, Message: "m1"}
	elsewhere = canon.FormatChatKey("testnet", "linked", "b")
)

// readEpochs reads, as a search of the test Space for target granted the test chat would, what a write is conditional
// on.
func (h *host) readEpochs(t testing.TB) suggest.Epochs {
	var epochs suggest.Epochs
	if err := h.control.Read(context.Background(), func(tx *sql.Tx) (err error) {
		epochs, err = suggest.ReadEpochs(context.Background(), tx, target,
			map[string][]string{user: {chat, elsewhere}})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return epochs
}

// markTarget flags target, as a member's window classifying m1 as needing a reply does: only a flagged target is
// read for or answered.
func (h *host) markTarget(t testing.TB) {
	if err := h.control.Write(context.Background(), func(tx *sql.Tx) error {
		return suggest.MarkReplyable(context.Background(), tx, suggest.Chat{Owner: user, Key: chat}, []string{"m1"})
	}); err != nil {
		t.Fatal(err)
	}
}

// put writes a row of the test Space's for target, asked from and with a memory of the test user's chat from, so it
// depends on that chat alone, generated at generation and conditional on epochs, and reports whether it wrote.
func (h *host) put(t testing.TB, from string, generation int64, epochs suggest.Epochs) bool {
	memory := suggest.Dependency{Chat: suggest.Chat{Owner: user, Key: from}, Memory: "memory"}
	entry := suggest.Entry{Key: suggest.Key{Space: space, Target: target, Model: "m", Prompt: "p"},
		TargetChat: memory.Chat,
		Generation: time.UnixMilli(generation), Epochs: epochs, Dependencies: []suggest.Dependency{memory},
		Options: []suggest.Option{{Text: "option", Memories: []suggest.Dependency{memory}}}}
	var wrote bool
	if err := h.control.Write(context.Background(), func(tx *sql.Tx) (err error) {
		wrote, err = suggest.Put(context.Background(), tx, user, entry, time.UnixMilli(generation))
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return wrote
}

// countRows counts the cache's rows, valid or not.
func (h *host) countRows(t testing.TB) int {
	var n int
	if err := h.control.Read(context.Background(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(context.Background(), "SELECT count(*) FROM suggestion_cache").Scan(&n)
	}); err != nil {
		t.Fatal(err)
	}
	return n
}

// assign assigns the test user's chat key to the test Space, so a row's options may come from it: a fixture, as no
// product code but authz's writes adds an assignment.
func (h *host) assign(t testing.TB, key string) {
	if err := h.control.Write(context.Background(), func(tx *sql.Tx) error {
		return handler.AssignChat(context.Background(), tx, space, user, key, 1)
	}); err != nil {
		t.Fatal(err)
	}
}

// holdTenant holds the test user's tenant writer until the returned release is called, so a change waits at its tenant
// transaction.
func (h *host) holdTenant(t testing.TB) (release func()) {
	f, closeFile, err := h.tenants.Open(context.Background(), user)
	if err != nil {
		t.Fatal(err)
	}
	held, done := make(chan struct{}), make(chan struct{})
	var writer sync.WaitGroup
	writer.Go(func() {
		if err := f.Write(context.Background(), func(*sql.Tx) error {
			close(held)
			<-done
			return nil
		}); err != nil {
			t.Error(err)
		}
	})
	<-held
	return func() {
		close(done)
		writer.Wait()
		if err := closeFile(); err != nil {
			t.Error(err)
		}
	}
}

// buildRevision is the test window of text as a live window carries an edit of m1: the message at a later revision.
func buildRevision(text string) apiv1server.UploadWindowRequest {
	req := upload(text, window.WaitMax)
	req.Messages[0].Revision = "1759483860000"
	req.WindowKey = DeriveKey(req)
	return req
}

// replyTo is the test window of text, its one message m2 replying to m1.
func replyTo(text string) apiv1server.UploadWindowRequest {
	req := upload(text, window.WaitMax, "m2")
	req.Messages[0].ReplyTo = "m1"
	req.WindowKey = DeriveKey(req)
	return req
}

// Each trigger of RFC §7.6 counts its invalidation in control.db before its tenant transaction: while the trigger waits
// at the tenant writer, a write of the epochs read before it, and one of the epochs read meanwhile, are refused. Once
// it finishes, a write of the epochs read meanwhile is still refused and one read afresh lands. A trigger whose
// invalidation is removed, or moved into or after its tenant transaction, lets the first write land.
func TestEachTriggerCountsItsInvalidationBeforeItsTenantWrite(t *testing.T) {
	t.Parallel()
	const dinner = "Dinner at Rasa at 7?"
	remembered := func(t testing.TB) []stub.Exchange { return openai.AnswerMemory(t, dinner, "Dinner at Rasa at 7.", nil) }
	for name, tc := range map[string]struct {
		// answers are the model's answers to every window the case uploads.
		answers func(t testing.TB) []stub.Exchange
		// remember uploads the dinner window first, which flags m1 and, unless forgotten, makes a memory citing it.
		remember, forgotten bool
		// from is the chat the cached row's memory is of: the test chat unless set.
		from string
		// trigger runs the trigger, given the id of the memory remember made.
		trigger func(t testing.TB, s *Service, ctx context.Context, memory string)
	}{
		"a delete of a source": {answers: remembered, remember: true,
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				if _, err := s.DeleteSource(ctx, apiv1server.DeleteSourceRequest{ChatKey: chat,
					MessageIds: []string{"m1"}}); err != nil {
					t.Error(err)
				}
			}},
		"a clear of the chat's memories": {answers: remembered, remember: true,
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				if _, err := s.ClearMemories(ctx, apiv1server.ClearMemoriesRequest{ChatKey: chat}); err != nil {
					t.Error(err)
				}
			}},
		"a delete of a memory": {answers: remembered, remember: true,
			trigger: func(t testing.TB, s *Service, ctx context.Context, memory string) {
				if _, err := NewMemories(s).Delete(ctx, apiv1server.MemoryServiceDeleteRequest{Id: memory}); err != nil {
					t.Error(err)
				}
			}},
		"an edit's invalidation": {
			answers: func(t testing.TB) []stub.Exchange {
				return slices.Concat(remembered(t), openai.AnswerMemory(t, "Dinner at Rasa at 8?", "", nil))
			},
			remember: true,
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				checkSummarisedAs(t, s, ctx, buildRevision("Dinner at Rasa at 8?"), 0)
			}},
		"an edit window": {
			answers: func(t testing.TB) []stub.Exchange { return openai.AnswerMemory(t, "Dinner at Rasa at 8?", "", nil) },
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				checkSummarisedAs(t, s, ctx, edit("Dinner at Rasa at 8?", "1759483860000", "m2"), 0)
			}},
		"a supersession": {
			answers: func(t testing.TB) []stub.Exchange {
				return slices.Concat(remembered(t), openai.AnswerMemory(t, "Moved to 8.", "Dinner at Rasa at 8.", nil, "m1"))
			},
			remember: true,
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				checkSummarisedAs(t, s, ctx, upload("Moved to 8.", window.WaitMax, "m2"), 1)
			}},
		"a later revision in a live window, of a target a row from another chat answers": {
			answers: func(t testing.TB) []stub.Exchange {
				return slices.Concat(remembered(t), openai.AnswerMemory(t, "Dinner at Rasa at 8?", "", nil))
			},
			remember: true, from: elsewhere,
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				checkSummarisedAs(t, s, ctx, buildRevision("Dinner at Rasa at 8?"), 0)
			}},
		"a later revision in a live window, of a flagged target no memory cites": {
			answers: func(t testing.TB) []stub.Exchange {
				return slices.Concat(openai.AnswerMemory(t, dinner, "", nil),
					openai.AnswerMemory(t, "Dinner at Rasa at 8?", "", nil))
			},
			remember: true, forgotten: true, from: elsewhere,
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				checkSummarisedAs(t, s, ctx, buildRevision("Dinner at Rasa at 8?"), 0)
			}},
		"a real reply": {
			answers: func(t testing.TB) []stub.Exchange {
				return slices.Concat(remembered(t), openai.AnswerNoReply(t, "Sure!"))
			},
			remember: true,
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				checkSummarisedAs(t, s, ctx, replyTo("Sure!"), 0)
			}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				h := boot(t, t.TempDir(), t.TempDir())
				ctx := h.signIn(t)
				h.markTarget(t)
				s := h.serve(stub.New(t, tc.answers(t)...), sink.New(t))
				var memory string
				switch {
				case tc.forgotten:
					checkSummarisedAs(t, s, ctx, upload(dinner, window.WaitMax), 0)
				case tc.remember:
					checkSummarisedAs(t, s, ctx, upload(dinner, window.WaitMax), 1)
					memory = listCiting(t, s, ctx, "m1")[0].Id
				}
				from := cmp.Or(tc.from, chat)
				if from != chat {
					h.assign(t, from)
				}
				before := h.readEpochs(t)
				release := h.holdTenant(t)
				var triggered sync.WaitGroup
				triggered.Go(func() { tc.trigger(t, s, ctx, memory) })
				synctest.Wait() // the trigger waits at the tenant writer
				if h.put(t, from, 1, before) {
					t.Error("a write of the epochs read before the trigger landed while its tenant write waited")
				}
				during := h.readEpochs(t)
				if h.put(t, from, 2, during) {
					t.Error("a write of the epochs read while the trigger was in flight landed before it finished")
				}
				release()
				triggered.Wait()
				if h.put(t, from, 3, during) {
					t.Error("a write of the epochs read while the trigger was in flight landed after it finished")
				}
				if !h.put(t, from, 4, h.readEpochs(t)) {
					t.Error("a write of the epochs read after the trigger was refused")
				}
			})
		})
	}
}

// A delete's finish rings every member of each Space it deleted rows from, so their phones drop what it took (C12), and
// an edit's or a supersession's finish deletes its rows ringing no one, since a stale option leaks nothing and the next
// open refreshes it. Each case deletes the one row, so a ring is told from none by its kind of change alone.
func TestADeleteRingsTheSpacesMembersAndAnEditRingsNone(t *testing.T) {
	t.Parallel()
	const dinner = "Dinner at Rasa at 7?"
	remembered := func(t testing.TB) []stub.Exchange { return openai.AnswerMemory(t, dinner, "Dinner at Rasa at 7.", nil) }
	for name, tc := range map[string]struct {
		answers func(t testing.TB) []stub.Exchange
		trigger func(t testing.TB, s *Service, ctx context.Context, memory string)
		rings   int
	}{
		"a delete of a source": {answers: remembered, rings: 1,
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				if _, err := s.DeleteSource(ctx, apiv1server.DeleteSourceRequest{ChatKey: chat,
					MessageIds: []string{"m1"}}); err != nil {
					t.Error(err)
				}
			}},
		"a delete of a memory": {answers: remembered, rings: 1,
			trigger: func(t testing.TB, s *Service, ctx context.Context, memory string) {
				if _, err := NewMemories(s).Delete(ctx, apiv1server.MemoryServiceDeleteRequest{Id: memory}); err != nil {
					t.Error(err)
				}
			}},
		"an edit's invalidation": {
			answers: func(t testing.TB) []stub.Exchange {
				return slices.Concat(remembered(t), openai.AnswerMemory(t, "Dinner at Rasa at 8?", "", nil))
			},
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				checkSummarisedAs(t, s, ctx, buildRevision("Dinner at Rasa at 8?"), 0)
			}},
		"a supersession": {
			answers: func(t testing.TB) []stub.Exchange {
				return slices.Concat(remembered(t), openai.AnswerMemory(t, "Moved to 8.", "Dinner at Rasa at 8.", nil, "m1"))
			},
			trigger: func(t testing.TB, s *Service, ctx context.Context, _ string) {
				checkSummarisedAs(t, s, ctx, upload("Moved to 8.", window.WaitMax, "m2"), 1)
			}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				h := boot(t, t.TempDir(), t.TempDir())
				ctx := h.signIn(t)
				h.markTarget(t)
				s := h.serve(stub.New(t, tc.answers(t)...), sink.New(t))
				checkSummarisedAs(t, s, ctx, upload(dinner, window.WaitMax), 1)
				memory := listCiting(t, s, ctx, "m1")[0].Id
				if !h.put(t, chat, 1, h.readEpochs(t)) {
					t.Fatal("the row was not written")
				}
				if err := h.control.Write(context.Background(), func(tx *sql.Tx) error {
					if err := handler.RegisterDevices(context.Background(), tx, user,
						apiv1.PushGateway_PUSH_GATEWAY_FCM); err != nil {
						return err
					}
					return handler.DropRings(context.Background(), tx)
				}); err != nil {
					t.Fatal(err)
				}
				tc.trigger(t, s, ctx, memory)
				if n := h.countRows(t); n != 0 {
					t.Fatalf("the change left %d rows; want its row deleted", n)
				}
				if n, err := handler.CountRings(context.Background(), h.control, user); err != nil || n != tc.rings {
					t.Errorf("the change left the member's device %d doorbells, %v; want %d", n, err, tc.rings)
				}
			})
		})
	}
}

// A tenant change that panics still finishes its invalidation: the count clears, and the epoch has moved.
func TestAPanickingChangeStillFinishesItsInvalidation(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		h.markTarget(t)
		s := h.serve(stub.New(t), sink.New(t))
		before := h.readEpochs(t)
		func() {
			defer func() {
				if recover() == nil {
					t.Error("the change's panic did not reach the caller")
				}
			}()
			_ = s.runInvalidation(ctx, suggest.Invalidation{Chat: suggest.Chat{Owner: user, Key: chat}, Memories: true},
				suggest.Superseded, func() error { panic("the tenant change failed") })
		}()
		if h.put(t, chat, 1, before) {
			t.Error("a write of the epochs read before the change landed")
		}
		if !h.put(t, chat, 2, h.readEpochs(t)) {
			t.Error("a write was refused after the panicking change: its invalidation never finished")
		}
	})
}

// A begin that fails runs neither the tenant change nor the finish: no epoch moves.
func TestAFailedBeginRunsNothing(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		h := boot(t, t.TempDir(), t.TempDir())
		ctx := h.signIn(t)
		h.markTarget(t)
		s := h.serve(stub.New(t), sink.New(t))
		before := h.readEpochs(t)
		gone, cancel := context.WithCancel(ctx)
		cancel()
		ran := false
		err := s.runInvalidation(gone, suggest.Invalidation{Chat: suggest.Chat{Owner: user, Key: chat}, Memories: true},
			suggest.Deleted, func() error { ran = true; return nil })
		if err == nil || ran {
			t.Errorf("a failed begin answered %v and ran the change %v; want its error, and no change", err, ran)
		}
		if !h.put(t, chat, 1, before) {
			t.Error("a write of the epochs read before the failed begin was refused: something moved them")
		}
	})
}

// A window answered from its receipt checkpoints control.db before it answers, since its first run may have stopped
// between its finish's commit and its checkpoint.
func TestAWindowReplayedFromItsReceiptCheckpointsBeforeItAnswers(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		h := boot(t, dir, t.TempDir())
		ctx := h.signIn(t)
		const dinner = "Dinner at Rasa at 7?"
		checkSummarisedAs(t, h.serve(stub.New(t, answerOneMemory(t)...), sink.New(t)), ctx,
			upload(dinner, window.WaitMax), 1)
		wal := filepath.Join(dir, store.ControlFile+"-wal")
		if info, err := os.Stat(wal); err != nil || info.Size() == 0 {
			t.Fatalf("control.db's WAL before the replay: %v, %v; want frames in it", info, err)
		}
		// A new process knows no landing, so the upload runs again and finds the receipt.
		checkSummarisedAs(t, h.serve(stub.New(t), sink.New(t)), ctx, upload(dinner, window.WaitMax), 1)
		if info, err := os.Stat(wal); err != nil || info.Size() != 0 {
			t.Errorf("control.db's WAL once the replay answered: %v, %v; want it truncated", info, err)
		}
	})
}

// A live window carrying a later revision of a flagged target erases that target's options, so its finish checkpoints
// control.db before the window answers: while a reader holds the WAL, the window answers a retry, not its summary, and
// logs NotScrubbed. Once the reader is gone, the retry checkpoints and answers.
func TestARevisedTargetsFinishCheckpointsBeforeTheWindowAnswers(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		dir := t.TempDir()
		h := boot(t, dir, t.TempDir())
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, slices.Concat(openai.AnswerMemory(t, "Dinner at Rasa at 7?", "", nil),
			openai.AnswerMemory(t, "Dinner at Rasa at 8?", "", nil))...), log)
		checkSummarisedAs(t, s, ctx, upload("Dinner at Rasa at 7?", window.WaitMax), 0)
		reader, err := sql.Open("sqlite", "file:"+filepath.Join(dir, store.ControlFile)+"?mode=ro")
		if err != nil {
			t.Fatal(err)
		}
		tx, err := reader.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
		var spaces int
		if err == nil {
			err = tx.QueryRowContext(ctx, "SELECT count(*) FROM spaces").Scan(&spaces) // takes its snapshot
		}
		if err != nil {
			t.Fatal(err)
		}
		if res, err := s.UploadWindow(ctx, buildRevision("Dinner at Rasa at 8?")); err != nil || res.GetPending() == nil ||
			res.GetSummary() != nil {
			t.Fatalf("the revision with a reader on control.db's WAL = %v, %v; want a retry with no summary", res, err)
		}
		<-log.Watch(sink.FormatLine(slog.LevelError, store.NotScrubbed) + `,"err_class"`)
		if err := errors.Join(tx.Rollback(), reader.Close()); err != nil {
			t.Fatal(err)
		}
		checkSummarisedAs(t, s, ctx, buildRevision("Dinner at Rasa at 8?"), 0)
	})
}
