package memories_test

import (
	"net/http"
	"slices"
	"testing"

	"telephone.computer/server/harness/host"
	"telephone.computer/server/harness/openai"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/logging"
)

// What the owner's phones send in the cases below; say and the edit add the sentinel, so no answer may hold it.
const (
	dinner    = "Dinner at Rasa at 7?"
	seeYou    = "See you there."
	moved     = "Moved to 8."
	movedEdit = "Dinner at Rasa at 8?"
)

// editRevision is the revision of dinner's edit to movedEdit.
const editRevision = "1759483860000"

// markStep is one call of a case: a delete of deletes, when it names any, then device's upload, answered with the
// messages marked. A free step makes no model call.
type markStep struct {
	device  int
	deletes []string
	upload  *apiv1.UploadWindowRequest
	marked  []string
	free    bool
}

// Each answer about a window names the messages of the upload that a current memory of the owner's cites, read when
// the server answers. A replay, and another of the owner's phones uploading messages the server already processed in
// other windows, name them too, with no model call; a delete, a supersession or an edit leaves its message unnamed.
func TestAnAnswerNamesTheMessagesACurrentMemoryCites(t *testing.T) {
	t.Parallel()
	live, edit := apiv1.WindowKind_WINDOW_KIND_LIVE, apiv1.WindowKind_WINDOW_KIND_EDIT
	say := func(id, text string) *apiv1.WindowMessage { return buildMessage(id, "", text+" "+sink.Sentinel) }
	cases := []struct {
		name    string
		answers func(t *testing.T) [][]stub.Exchange
		steps   []markStep
	}{{
		name: "a window names the message its memory cites",
		answers: func(t *testing.T) [][]stub.Exchange {
			return [][]stub.Exchange{openai.AnswerMemory(t, dinner, "Dinner at Rasa at 7.", nil)}
		},
		steps: []markStep{{upload: buildUpload(live, say("m1", dinner), say("m2", seeYou)), marked: []string{"m1"}}},
	}, {
		name: "another phone's window of processed messages names them, as a replay does",
		answers: func(t *testing.T) [][]stub.Exchange {
			return [][]stub.Exchange{openai.AnswerMemory(t, dinner, "Dinner at Rasa at 7.", nil),
				openai.AnswerNoReply(t, seeYou)}
		},
		steps: []markStep{
			{upload: buildUpload(live, say("m1", dinner)), marked: []string{"m1"}},
			{upload: buildUpload(live, say("m2", seeYou))},
			{device: 1, upload: buildUpload(live, say("m1", dinner), say("m2", seeYou)), marked: []string{"m1"},
				free: true},
			{device: 1, upload: buildUpload(live, say("m1", dinner)), marked: []string{"m1"}, free: true},
		},
	}, {
		name: "a deleted message's window names none",
		answers: func(t *testing.T) [][]stub.Exchange {
			return [][]stub.Exchange{openai.AnswerMemory(t, dinner, "Dinner at Rasa at 7.", nil)}
		},
		steps: []markStep{
			{upload: buildUpload(live, say("m1", dinner)), marked: []string{"m1"}},
			{device: 1, deletes: []string{"m1"}, upload: buildUpload(live, say("m1", dinner)), free: true},
		},
	}, {
		name: "a superseded memory's message is not named",
		answers: func(t *testing.T) [][]stub.Exchange {
			return [][]stub.Exchange{openai.AnswerMemory(t, dinner, "Dinner at Rasa at 7.", nil),
				openai.AnswerMemory(t, moved, "Dinner at Rasa at 8.", nil, "m1")}
		},
		steps: []markStep{
			{upload: buildUpload(live, say("m1", dinner)), marked: []string{"m1"}},
			{upload: buildUpload(live, say("m2", moved)), marked: []string{"m2"}},
			{device: 1, upload: buildUpload(live, say("m1", dinner), say("m2", moved)), marked: []string{"m2"},
				free: true},
		},
	}, {
		name: "an edit's invalidated memory leaves its message unnamed",
		answers: func(t *testing.T) [][]stub.Exchange {
			return [][]stub.Exchange{openai.AnswerMemory(t, dinner, "Dinner at Rasa at 7.", nil),
				openai.AnswerMemory(t, movedEdit, "", nil)}
		},
		steps: []markStep{
			{upload: buildUpload(live, say("m1", dinner)), marked: []string{"m1"}},
			{upload: buildUpload(edit, buildMessage("m1", editRevision, movedEdit+" "+sink.Sentinel))},
			{device: 1, upload: buildUpload(live, say("m1", dinner)), free: true},
		},
	}}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			log := sink.New(t)
			models := stub.New(t, slices.Concat(c.answers(t)...)...)
			url, control := host.BootMux(t, models, logging.New(log))
			phones := []*http.Client{signInWithPaidChat(t, url), signIn(t, url)}
			for i, step := range c.steps {
				windows := apiv1connect.NewChatServiceClient(phones[step.device], url)
				if len(step.deletes) > 0 {
					if _, err := windows.DeleteSource(t.Context(), &apiv1.DeleteSourceRequest{ChatKey: chat,
						MessageIds: step.deletes}); err != nil {
						t.Fatal(err)
					}
				}
				sent, rows := len(stub.ListSent(models)), countLedger(t, control)
				answer, err := windows.UploadWindow(t.Context(), step.upload)
				if err != nil {
					t.Fatalf("step %d: UploadWindow: %v", i, err)
				}
				if got := answer.GetSummary().GetMarked(); answer.GetSummary() == nil ||
					!slices.Equal(got, step.marked) {
					t.Errorf("step %d: the answer marks %v (summary %v); want %v", i, got, answer.GetSummary(),
						step.marked)
				}
				if form, holds := sink.FindSentinel(answer.String()); holds {
					t.Errorf("step %d: the answer holds the window's text, %s", i, form)
				}
				if step.free && (len(stub.ListSent(models)) != sent || countLedger(t, control) != rows) {
					t.Errorf("step %d made %d model calls and %d ledger rows; want none", i,
						len(stub.ListSent(models))-sent, countLedger(t, control)-rows)
				}
			}
			sink.Clean(t, log, `"msg":"call","procedure":"`+apiv1connect.ChatServiceUploadWindowProcedure+`"`)
		})
	}
}
