package spaces_test

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/spaces"
	"telephone.computer/server/store"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// group is the canonical chat whose messages the test rows answer.
const group = "group-revoke"

// sharing is the test Space with ana its owner, sharing chatA, and ben a member through its link, sharing chatB one by
// one and, while his Select All is on, chatC too; each has a device the server rings.
type sharing struct {
	s   *spaces.Service
	f   *database.File
	log *sink.Writer
	as  map[string]context.Context
}

// newSharing makes the Space on a fresh control.db, with ben's Select All on when selectAll.
func newSharing(t *testing.T, selectAll bool) *sharing {
	ctx := t.Context()
	sh := &sharing{f: control.Open(t), log: sink.New(t), as: map[string]context.Context{}}
	sh.s = spaces.New(sh.f, (&bucket.Landing{}).Wait, true, logging.New(sh.log))
	for _, user := range []string{"ana", "ben"} {
		c, err := signIn(ctx, sh.f, user, apiv1.Provider_PROVIDER_DEV)
		if err != nil {
			t.Fatal(err)
		}
		sh.as[user] = c
	}
	if _, err := sh.s.Create(sh.as["ana"], makeCreateRequest(chatA)); err != nil {
		t.Fatal(err)
	}
	link, err := sh.s.CreateLink(sh.as["ana"], apiv1server.CreateLinkRequest{SpaceId: space})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := sh.s.RequestToJoin(sh.as["ben"], apiv1server.SpaceServiceRequestToJoinRequest{
		Token: sensitive.NewSecret(link.GetToken()),
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := sh.s.AcceptJoinRequest(sh.as["ana"], apiv1server.AcceptJoinRequestRequest{SpaceId: space,
		UserId: "ben"}); err != nil {
		t.Fatal(err)
	}
	if _, err := sh.s.Assign(sh.as["ben"], apiv1server.SpaceServiceAssignRequest{SpaceId: space,
		Chats: makeChats(chatB)}); err != nil {
		t.Fatal(err)
	}
	if selectAll {
		if _, err := sh.s.SetSelectAll(sh.as["ben"], apiv1server.SetSelectAllRequest{SpaceId: space,
			On: true}); err != nil {
			t.Fatal(err)
		}
	}
	if err := sh.f.Write(ctx, func(tx *sql.Tx) error {
		for _, user := range []string{"ana", "ben"} {
			if err := handler.RegisterDevices(ctx, tx, user, apiv1.PushGateway_PUSH_GATEWAY_FCM); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return sh
}

// put writes, as ana, the Space's row for message of group, asked from her copy of it, chatA, from a memory of owner's
// chat, at the epochs as they stand, and reports whether it wrote, failing t on an error.
func (sh *sharing) put(t *testing.T, message, owner, chat string) bool {
	wrote, err := sh.write(t.Context(), message, owner, chat)
	if err != nil {
		t.Fatal(err)
	}
	return wrote
}

// write is put returning its error, for a goroutine other than the test's, which must not call t.Fatal.
func (sh *sharing) write(ctx context.Context, message, owner, chat string) (bool, error) {
	memory := suggest.Dependency{Chat: suggest.Chat{Owner: owner, Key: chat}, Memory: "memory-" + message}
	asked := suggest.Chat{Owner: "ana", Key: chatA}
	entry := suggest.Entry{Key: suggest.Key{Space: space, Target: suggest.Target{Canonical: group, Message: message},
		Model: "m", Prompt: "p"}, TargetChat: asked, Generation: time.UnixMilli(1),
		Epochs:       suggest.Epochs{Chats: map[suggest.Chat]int64{memory.Chat: 0, asked: 0}},
		Dependencies: []suggest.Dependency{memory},
		Options:      []suggest.Option{{Text: sensitive.NewText("option"), Memories: []suggest.Dependency{memory}}}}
	var wrote bool
	err := sh.f.Write(ctx, func(tx *sql.Tx) (err error) {
		wrote, err = suggest.Put(ctx, tx, "ana", entry, time.UnixMilli(2))
		return err
	})
	return wrote, err
}

// listTargets lists the messages the Space's rows answer, valid or not.
func (sh *sharing) listTargets(t *testing.T) []string {
	var messages []string
	if err := sh.f.Read(t.Context(), func(tx *sql.Tx) error {
		var listed string
		err := tx.QueryRowContext(t.Context(), "SELECT coalesce(group_concat(message_id, ' '), '') FROM "+
			"(SELECT message_id FROM suggestion_cache ORDER BY message_id)").Scan(&listed)
		messages = strings.Fields(listed)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return messages
}

// countRings counts the doorbells waiting for user's devices, failing t on an error.
func (sh *sharing) countRings(t *testing.T, user string) int {
	n, err := handler.CountRings(t.Context(), sh.f, user)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// dropRings deletes every waiting doorbell, as the deferred ticker does once it has sent them.
func (sh *sharing) dropRings(t *testing.T) {
	if err := sh.f.Write(t.Context(), func(tx *sql.Tx) error {
		return handler.DropRings(t.Context(), tx)
	}); err != nil {
		t.Fatal(err)
	}
}

// readWALBytes is the size of control.db's WAL: 0 once a checkpoint truncated it, until the next commit.
func (sh *sharing) readWALBytes(t *testing.T) int64 {
	var path string
	if err := sh.f.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT file FROM pragma_database_list WHERE name = 'main'").Scan(&path)
	}); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path + "-wal")
	if err != nil {
		t.Fatal(err)
	}
	return info.Size()
}

// Each call that takes a chat's sharing away deletes, in its own transaction, the Space's rows whose options came from
// that chat, and no other row; truncates control.db's WAL before it answers, so no frame of a deleted row stays on
// disk (security condition 1); and rings every member's devices, so their phones ask again for the options they hold.
func TestEachRevocationDeletesTheRowsOfTheChatsItUnshares(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		selectAll bool
		revoke    func(sh *sharing) error
		want      []string
	}{
		"an unassign": {false, func(sh *sharing) error {
			_, err := sh.s.Unassign(sh.as["ben"], apiv1server.SpaceServiceUnassignRequest{SpaceId: space,
				Chats: makeChats(chatB)})
			return err
		}, []string{"from-a"}},
		"Select All turned off, keeping a chat assigned one by one": {true, func(sh *sharing) error {
			_, err := sh.s.SetSelectAll(sh.as["ben"], apiv1server.SetSelectAllRequest{SpaceId: space, On: false})
			return err
		}, []string{"from-a", "from-b"}},
		"a member leaving": {true, func(sh *sharing) error {
			_, err := sh.s.Leave(sh.as["ben"], apiv1server.LeaveRequest{SpaceId: space})
			return err
		}, []string{"from-a"}},
		"a member removed": {true, func(sh *sharing) error {
			_, err := sh.s.RemoveMember(sh.as["ana"], apiv1server.RemoveMemberRequest{SpaceId: space, UserId: "ben"})
			return err
		}, []string{"from-a"}},
		"the Space deleted": {true, func(sh *sharing) error {
			_, err := sh.s.Delete(sh.as["ana"], apiv1server.SpaceServiceDeleteRequest{SpaceId: space})
			return err
		}, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			sh := newSharing(t, tc.selectAll)
			written := []bool{sh.put(t, "from-a", "ana", chatA), sh.put(t, "from-b", "ben", chatB)}
			if tc.selectAll {
				written = append(written, sh.put(t, "from-c", "ben", chatC))
			}
			if slices.Contains(written, false) {
				t.Fatalf("the rows were written %v; want each", written)
			}
			sh.dropRings(t)
			if err := tc.revoke(sh); err != nil {
				t.Fatal(err)
			}
			if got := sh.listTargets(t); !slices.Equal(got, tc.want) {
				t.Errorf("the cache keeps the rows for %q; want %q", got, tc.want)
			}
			if n := sh.readWALBytes(t); n != 0 {
				t.Errorf("control.db's WAL holds %d bytes once the call answered; want it truncated", n)
			}
			if n := sh.countRings(t, "ana"); n != 1 {
				t.Errorf("ana's device has %d doorbells waiting; want one", n)
			}
		})
	}
}

// In a lapsed Space, an unassign deletes the rows of the chat it unassigned alone: the rows of the chats still assigned
// stay, its caller's other chat's too, since a lapse is no revocation and the suggestions already made keep showing
// (SP-8).
func TestALapsedSpacesUnassignKeepsTheRowsOfTheChatsStillAssigned(t *testing.T) {
	t.Parallel()
	sh := newSharing(t, false)
	if _, err := sh.s.Assign(sh.as["ben"], apiv1server.SpaceServiceAssignRequest{SpaceId: space,
		Chats: makeChats(chatC)}); err != nil {
		t.Fatal(err)
	}
	if !sh.put(t, "from-a", "ana", chatA) || !sh.put(t, "from-b", "ben", chatB) || !sh.put(t, "from-c", "ben", chatC) {
		t.Fatal("the rows were not written")
	}
	if err := handler.PayUntil(t.Context(), sh.f, space, time.Now().Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := sh.s.Unassign(sh.as["ben"], apiv1server.SpaceServiceUnassignRequest{SpaceId: space,
		Chats: makeChats(chatB)}); err != nil {
		t.Fatal(err)
	}
	if got := sh.listTargets(t); !slices.Equal(got, []string{"from-a", "from-c"}) {
		t.Errorf("the lapsed Space keeps the rows for %q; want the still-assigned chats'", got)
	}
}

// A generation's Put racing ben's Unassign of the chat its options came from leaves no row, whichever commits first:
// the Put after it writes nothing, and the Unassign after it deletes what the Put wrote.
func TestAPutRacingAnUnassignLeavesNoRow(t *testing.T) {
	t.Parallel()
	unassign := func(sh *sharing) {
		if _, err := sh.s.Unassign(sh.as["ben"], apiv1server.SpaceServiceUnassignRequest{SpaceId: space,
			Chats: makeChats(chatB)}); err != nil {
			t.Error(err)
		}
	}
	for name, run := range map[string]func(sh *sharing){
		"the unassign first": func(sh *sharing) {
			unassign(sh)
			if sh.put(t, "from-b", "ben", chatB) {
				t.Error("a Put after the unassign wrote")
			}
		},
		"the put first": func(sh *sharing) {
			if !sh.put(t, "from-b", "ben", chatB) {
				t.Error("a Put before the unassign wrote nothing")
			}
			unassign(sh)
		},
		"both at once": func(sh *sharing) {
			var racing sync.WaitGroup
			racing.Go(func() {
				if _, err := sh.write(t.Context(), "from-b", "ben", chatB); err != nil {
					t.Error(err)
				}
			})
			racing.Go(func() { unassign(sh) })
			racing.Wait()
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			for range 10 {
				sh := newSharing(t, false)
				run(sh)
				if got := sh.listTargets(t); len(got) != 0 {
					t.Fatalf("the cache keeps the rows for %q; want none", got)
				}
			}
		})
	}
}

// A revoking call whose WAL a reader holds past the busy timeout, so that it is not truncated, answers Unavailable and
// logs NotScrubbed with the error's class alone, and the change stands; once the reader is gone, its retry truncates
// the WAL, whether it changes nothing (an unassign) or is refused as the change left it (a member who left, a Space
// gone).
func TestARevocationThatCannotTruncateTheWALAnswersUnavailable(t *testing.T) {
	t.Parallel()
	for name, revoke := range map[string]func(sh *sharing) error{
		"an unassign": func(sh *sharing) error {
			_, err := sh.s.Unassign(sh.as["ben"], apiv1server.SpaceServiceUnassignRequest{SpaceId: space,
				Chats: makeChats(chatB)})
			return err
		},
		"a member leaving": func(sh *sharing) error {
			_, err := sh.s.Leave(sh.as["ben"], apiv1server.LeaveRequest{SpaceId: space})
			return err
		},
		"the Space deleted": func(sh *sharing) error {
			_, err := sh.s.Delete(sh.as["ana"], apiv1server.SpaceServiceDeleteRequest{SpaceId: space})
			if errors.Is(err, authz.ErrNotMember) {
				return nil // a retry of a Delete that landed is refused as of a Space gone
			}
			return err
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				ctx := t.Context()
				sh := newSharing(t, false)
				if !sh.put(t, "from-b", "ben", chatB) {
					t.Fatal("the row was not written")
				}
				reading, release := make(chan struct{}), make(chan struct{})
				var reader sync.WaitGroup
				reader.Go(func() {
					if err := sh.f.Read(ctx, func(tx *sql.Tx) error {
						var n int
						err := tx.QueryRowContext(ctx, "SELECT count(*) FROM suggestion_cache").Scan(&n) // its snapshot
						close(reading)
						<-release
						return err
					}); err != nil {
						t.Error(err)
					}
				})
				<-reading
				if err := revoke(sh); connect.CodeOf(err) != connect.CodeUnavailable ||
					!errors.Is(err, store.ErrNotScrubbed) {
					t.Fatalf("the call with a reader on the WAL = %v; want Unavailable, %v", err, store.ErrNotScrubbed)
				}
				sink.Await(t, sh.log, sink.FormatLine(slog.LevelError, store.NotScrubbed)+`,"err_class"`)
				if got := sh.listTargets(t); len(got) != 0 {
					t.Errorf("the cache keeps the rows for %q; want none: the change stands", got)
				}
				close(release)
				reader.Wait()
				if err := revoke(sh); err != nil {
					t.Fatalf("the call retried once the reader is gone = %v", err)
				}
				if n := sh.readWALBytes(t); n != 0 {
					t.Errorf("control.db's WAL holds %d bytes once the retry answered; want it truncated", n)
				}
			})
		})
	}
}

// An unassign, or Select All turned off, rings every member's devices even when the Space holds no row from the chat:
// a phone may hold options whose row a restore's expiry or a newer generation already took, and it asks again.
func TestAnUnsharingRingsTheMembersWithNoRowToDelete(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		selectAll bool
		revoke    func(sh *sharing) error
	}{
		"an unassign": {false, func(sh *sharing) error {
			_, err := sh.s.Unassign(sh.as["ben"], apiv1server.SpaceServiceUnassignRequest{SpaceId: space,
				Chats: makeChats(chatB)})
			return err
		}},
		"Select All turned off": {true, func(sh *sharing) error {
			_, err := sh.s.SetSelectAll(sh.as["ben"], apiv1server.SetSelectAllRequest{SpaceId: space, On: false})
			return err
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			sh := newSharing(t, tc.selectAll)
			sh.dropRings(t)
			if err := tc.revoke(sh); err != nil {
				t.Fatal(err)
			}
			if n := sh.countRings(t, "ana"); n != 1 {
				t.Errorf("ana's device has %d doorbells waiting; want one", n)
			}
		})
	}
}
