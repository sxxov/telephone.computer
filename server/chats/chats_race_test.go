package chats

import (
	"database/sql"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"testing"
	"testing/synctest"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/window"
)

func TestRacingWindowsOfOneChat(t *testing.T) {
	t.Parallel()
	const dinner = "Dinner at Rasa at 7?"
	for name, tc := range map[string]struct {
		second apiv1server.UploadWindowRequest
		delete string
		// flagged is what the second window's answer flags: the first window's flag of a message both hold.
		flagged []string
	}{
		"two devices with overlapping messages":  {second: makeHistory(dinner), flagged: []string{"m1"}},
		"a delete while the second window waits": {second: upload("Lunch tomorrow?", window.WaitMax, "m2"), delete: "m2"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				h := boot(t, t.TempDir(), t.TempDir())
				first := h.signIn(t)
				second, _ := h.uploadDevice(t)
				open := make(chan struct{})
				s := h.serve(&http.Client{Transport: late{stub.New(t, answerOneMemory(t)...).Transport, open, nil}}, log)

				var uploads sync.WaitGroup
				uploads.Go(func() {
					res, err := s.UploadWindow(first, upload(dinner, window.WaitMax))
					checkSummarised(t, res, err, false)
				})
				synctest.Wait() // the first window holds the lane at the model
				uploads.Go(func() {
					res, err := s.UploadWindow(second, tc.second)
					if summary := res.GetSummary(); err != nil || summary == nil || summary.GetMemories() != 0 ||
						!slices.Equal(summary.GetReplyable(), tc.flagged) {
						t.Errorf("second window = %v, %v; want a summary of no memory, flagging %q", res, err, tc.flagged)
					}
				})
				synctest.Wait() // the second window has entered admission while the first is held
				if tc.delete != "" {
					if _, err := s.DeleteSource(second, apiv1server.DeleteSourceRequest{
						ChatKey: chat, MessageIds: []string{tc.delete},
					}); err != nil {
						t.Error(err)
					}
				}
				close(open)
				uploads.Wait()

				if used := h.readUsage(t); used != 1 {
					t.Errorf("the Space funded %d messages; want the first window's one", used)
				}
				if tc.delete != "" {
					if left := listCiting(t, s, second, tc.delete); len(left) != 0 {
						t.Errorf("the deleted message is cited by %v; want none", listCited(left))
					}
				}
			})
		})
	}
}

// Hold the control writer until the run times out on the harness clock, after its tenant commit. Reopen both files
// with a fresh service and let the device's repeat apply the control effects from the receipt.
func TestARestartRecoversAWindowWithOnlyItsTenantCommit(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		dir, bucket := t.TempDir(), t.TempDir()
		h := boot(t, dir, bucket)
		ctx := h.signIn(t)
		s := h.serve(stub.New(t, answerOneMemory(t)...), log)
		held, release := make(chan struct{}), make(chan struct{})
		var writes sync.WaitGroup
		writes.Go(func() {
			if err := h.control.Write(ctx, func(*sql.Tx) error {
				close(held)
				<-release
				return nil
			}); err != nil {
				t.Error(err)
			}
		})
		<-held
		const dinner = "Dinner at Rasa at 7?"
		if res, err := s.UploadWindow(ctx, upload(dinner, 0)); err != nil || res.GetPending() == nil {
			t.Errorf("first upload = %v, %v; want pending", res, err)
		}
		sink.Await(t, log, sink.FormatLine(slog.LevelError, NotProcessed)+`,"err_class"`)
		close(release)
		writes.Wait()
		synctest.Wait()
		if !h.hasReceipt(t) || h.isCommitted(t) {
			t.Fatal("the first server did not stop between the tenant and control commits")
		}
		if err := h.control.Close(); err != nil {
			t.Fatal(err)
		}

		h = boot(t, dir, bucket)
		s = h.serve(stub.New(t), sink.New(t))
		res, err := s.UploadWindow(ctx, upload(dinner, window.WaitMax))
		checkSummarised(t, res, err, false)
		if used := h.readUsage(t); used != 1 || !h.isCommitted(t) {
			t.Errorf("the resumed window committed %v and funded %d messages; want one committed message",
				h.isCommitted(t), used)
		}
		h.land(t)
		res, err = s.UploadWindow(ctx, upload(dinner, 0))
		checkSummarised(t, res, err, true)
	})
}
