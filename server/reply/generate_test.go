package reply

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"testing"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/harness/openai"
	"telephone.computer/server/llm"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// The test's Space, and the group whose copies ana's and ben's chats are, by its canonical id.
const (
	family = "00000000-0000-4000-8000-0000000000f2"
	group  = "group-picnic"
)

// addFamily adds family to f, paid for with no end, with ana as its owner and ben as a member, each with their copy of
// the group registered and assigned there, and the group's message m1 flagged.
func addFamily(t *testing.T, f *database.File) {
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		ctx, q := t.Context(), controldb.New(tx)
		if err := q.AddSpace(ctx, controldb.AddSpaceParams{ID: family, Name: "Family",
			Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE}); err != nil {
			return err
		}
		for i, user := range []string{"ana", "ben"} {
			if err := q.AddUser(ctx, controldb.AddUserParams{ID: user, Provider: apiv1.Provider_PROVIDER_DEV,
				Subject: user, CreatedAt: 1}); err != nil {
				return err
			}
			role := apiv1.Role_ROLE_MEMBER
			if i == 0 {
				role = apiv1.Role_ROLE_OWNER
			}
			if err := handler.AddMember(ctx, tx, family, user, role, int64(i)); err != nil {
				return err
			}
			if err := q.RegisterChat(ctx, controldb.RegisterChatParams{OwnerID: user, ChatKey: "chat-" + user,
				CanonicalID: group, RegisteredAt: 1}); err != nil {
				return err
			}
			if err := handler.AssignChat(ctx, tx, family, user, "chat-"+user, 1); err != nil {
				return err
			}
		}
		if err := suggest.MarkReplyable(ctx, tx, suggest.Chat{Owner: "ana", Key: "chat-ana"}, []string{"m1"}); err != nil {
			return err
		}
		return q.GrantEntitlement(ctx, family)
	}); err != nil {
		t.Fatal(err)
	}
}

// buildRequest is user's call for the options of m1, from their copy of the group.
func buildRequest(user string) apiv1server.GenerateRequest {
	return apiv1server.GenerateRequest{SpaceId: family, ChatKey: "chat-" + user,
		Target: apiv1server.WindowMessage{Id: "m1", Sender: "aisha", SentAt: time.UnixMilli(1),
			Parts: []apiv1server.WindowPart{{Text: sensitive.NewText("Are you free on Saturday? " + sink.Sentinel)}}},
		Participants: []apiv1server.Participant{{Id: "aisha", Name: sensitive.NewText("Aisha")}}}
}

// runAnswer starts user's answer from start and waits for it to end.
func runAnswer(t *testing.T, s *Service, user string, start generateStart) {
	f := s.joinGenerate(t.Context(), user, start, buildRequest(user))
	<-f.done
}

// An answer whose start missed, but which starts only after another member's answer for the target has written its
// row, keeps that row and asks the model nothing: ben's start reads before ana's answer runs, and his answer starts
// once hers has ended, so no flight is left to join. The stub answers one generation, so a second run fails the test,
// and the row keeps ana's generation.
func TestAnAnswerStartedAfterTheRowWasWrittenKeepsIt(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	addFamily(t, f)
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, store.TenantFiles), 0o700); err != nil {
		t.Fatal(err)
	}
	option := openai.ReplyOption{Text: "Saturday works! " + sink.Sentinel}
	models := stub.New(t, openai.AnswerReplyOptions(t, "Saturday plans "+sink.Sentinel, option)...)
	log := sink.New(t)
	s := New(f, store.NewTenants(dir), llm.New(models, sensitive.NewSecret(sink.Sentinel),
		func(context.Context, llm.Usage) {}), logging.New(log))

	bens, err := s.readGenerateStart(t.Context(), "ben", buildRequest("ben"))
	if err != nil || bens.found {
		t.Fatalf("ben's start found %v, %v; want a miss", bens.found, err)
	}
	anas, err := s.readGenerateStart(t.Context(), "ana", buildRequest("ana"))
	if err != nil {
		t.Fatal(err)
	}
	runAnswer(t, s, "ana", anas)
	runAnswer(t, s, "ben", bens)

	var generation int64
	var text string
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		options, found, err := suggest.Find(t.Context(), tx, "ben", bens.key)
		if err == nil && (!found || len(options) != 1) {
			t.Errorf("ben finds %d options, %v; want ana's one", len(options), found)
		}
		if err != nil {
			return err
		}
		// the row's text as it was bound: an option's Text is a sensitive.Text no test here may reveal
		if err := tx.QueryRowContext(t.Context(), "SELECT text FROM suggestion_options").Scan(&text); err != nil {
			return err
		}
		return tx.QueryRowContext(t.Context(), "SELECT generation FROM suggestion_cache").Scan(&generation)
	}); err != nil {
		t.Fatal(err)
	}
	if text != option.Text {
		t.Errorf("the row holds an option of %d bytes; want ana's", len(text))
	}
	if generation != anas.at.UnixMilli() {
		t.Errorf("the row holds the generation begun at %d; want ana's, begun at %d", generation, anas.at.UnixMilli())
	}
}
