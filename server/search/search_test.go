package search_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/authz"
	"telephone.computer/server/harness/handler"
	"telephone.computer/server/search"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/server/vector"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/sensitive"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

const family = "space-family"

// The chats: ana's, assigned to family; bob's assigned one; and bob's other, registered but not assigned.
var (
	anas      = suggest.Chat{Owner: "ana", Key: "chat-ana"}
	bobs      = suggest.Chat{Owner: "bob", Key: "chat-bob"}
	bobsOther = suggest.Chat{Owner: "bob", Key: "chat-bob-other"}
)

// fillSpace fills control.db: ana owns family, which is paid for, and bob and eve are members; ana and bob assigned one
// chat each, and bob registered another he did not assign. Eve is in no other Space.
func fillSpace(t *testing.T, f *database.File) {
	err := f.Write(t.Context(), func(tx *sql.Tx) error {
		q := controldb.New(tx)
		for _, user := range []string{"ana", "bob", "eve", "zed"} {
			if err := q.AddUser(t.Context(), controldb.AddUserParams{ID: user, Provider: apiv1.Provider_PROVIDER_DEV,
				Subject: user}); err != nil {
				return err
			}
		}
		if err := q.AddSpace(t.Context(), controldb.AddSpaceParams{ID: family, Name: "Family",
			Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE}); err != nil {
			return err
		}
		for i, m := range []struct {
			user string
			role apiv1.Role
		}{{"ana", apiv1.Role_ROLE_OWNER}, {"bob", apiv1.Role_ROLE_MEMBER}, {"eve", apiv1.Role_ROLE_MEMBER}} {
			if err := handler.AddMember(t.Context(), tx, family, m.user, m.role, int64(i)); err != nil {
				return err
			}
		}
		for _, c := range []suggest.Chat{anas, bobs, bobsOther} {
			if err := q.RegisterChat(t.Context(), controldb.RegisterChatParams{OwnerID: c.Owner, ChatKey: c.Key,
				CanonicalID: c.Key}); err != nil {
				return err
			}
		}
		for _, c := range []suggest.Chat{anas, bobs} {
			if err := handler.AssignChat(t.Context(), tx, family, c.Owner, c.Key, 0); err != nil {
				return err
			}
		}
		// the query's target is flagged, as a member's window classifying it does: only a flagged target is answered
		if err := suggest.MarkReplyable(t.Context(), tx, anas, []string{"m1"}); err != nil {
			return err
		}
		return q.GrantEntitlement(t.Context(), family)
	})
	if err != nil {
		t.Fatal(err)
	}
}

// openTenants opens the tenant files of a new data directory.
func openTenants(t *testing.T) *store.Tenants {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, store.TenantFiles), 0o700); err != nil {
		t.Fatal(err)
	}
	return store.NewTenants(dir)
}

// memory is a memory to add to its chat's owner's file.
type memory struct {
	chat             suggest.Chat
	id, content      string
	speaker, subject string
	vector           []float32
	created          int64
	// sent is when its first cited message was sent, in Unix milliseconds.
	sent int64
}

// remember adds memories to their owners' files in tenants.
func remember(t *testing.T, tenants *store.Tenants, memories ...memory) {
	for _, m := range memories {
		f, release, err := tenants.Open(t.Context(), m.chat.Owner)
		if err != nil {
			t.Fatal(err)
		}
		err = f.Write(t.Context(), func(tx *sql.Tx) error {
			return tenantdb.New(tx).AddMemory(t.Context(), tenantdb.AddMemoryParams{ID: m.id, ChatKey: m.chat.Key,
				WindowKey: "w-" + m.id, Content: m.content, Speaker: m.speaker, Subject: m.subject,
				SourceStart: m.sent, Vector: vector.Encode(m.vector), Model: "m", Prompt: "p", CreatedAt: m.created})
		})
		if err := errors.Join(err, release()); err != nil {
			t.Fatal(err)
		}
	}
}

// spaceMemories is each memory of family's chats and of bob's other chat. Every one matches the query's words, people
// or chat; bob's other chat's matches all three, and the vector best.
var spaceMemories = []memory{
	{anas, "a-recent", "Ana asked about the weekend", "ana", "", []float32{0, 1}, 3, 1_700_000_003_000},
	{bobs, "b-picnic", "Bob is bringing a picnic blanket", "bob", "", []float32{1, 1}, 1, 1_700_000_001_000},
	{bobs, "b-cara", "Cara is vegetarian", "bob", "cara", []float32{1, 0.2}, 2, 1_700_000_002_000},
	{bobsOther, "o-secret", "Bob's picnic with Cara is a surprise", "cara", "cara", []float32{1, 0}, 4, 1_700_000_004_000},
}

// buildQuery returns ana's search in family for a target in her chat about a picnic with Cara.
func buildQuery(actor string) search.Query {
	return search.Query{Actor: actor, Space: family,
		Target: suggest.Target{Canonical: anas.Key, Message: "m1"}, Words: sensitive.NewText("Picnic on Saturday?"),
		People: []string{"cara"}, Vector: []float32{1, 0}, Limit: 10}
}

func listIDs(hits []search.Hit) []string {
	out := make([]string, len(hits))
	for i, h := range hits {
		out[i] = h.Memory
	}
	return out
}

// A search reads only the chats authz grants: an unassigned chat's memories are never read, though they match the
// query best (T11), until its owner's Select All covers it. The hits come reranked by vector, from every kind of
// candidate: the target chat's recent memories, the words' and the same people's.
func TestSearchReadsOnlyTheChatsAuthzGrantsRerankedByVector(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		selectAll bool
		want      []string
	}{
		"bob's other chat unassigned": {false, []string{"b-cara", "b-picnic", "a-recent"}},
		"bob's Select All on":         {true, []string{"o-secret", "b-cara", "b-picnic", "a-recent"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, tenants := control.Open(t), openTenants(t)
			fillSpace(t, f)
			remember(t, tenants, spaceMemories...)
			if tc.selectAll {
				if err := f.Write(t.Context(), func(tx *sql.Tx) error {
					// no product code but authz's writes turns Select All on
					_, err := tx.ExecContext(t.Context(), "UPDATE space_members SET select_all_since = 1 "+
						"WHERE space_id = ? AND user_id = 'bob'", family)
					return err
				}); err != nil {
					t.Fatal(err)
				}
			}
			r, err := search.NewSearcher(f, tenants, time.Minute).Search(t.Context(), buildQuery("ana"))
			if err != nil {
				t.Fatal(err)
			}
			if got := listIDs(r.Hits); !slices.Equal(got, tc.want) {
				t.Errorf("hits %v, want %v", got, tc.want)
			}
			if r.Asked != 2 || r.Answered != 2 {
				t.Errorf("asked %d and %d answered, want 2 and 2", r.Asked, r.Answered)
			}
			if _, read := r.Epochs.Chats[bobsOther]; read != tc.selectAll {
				t.Errorf("epochs %v: bob's other chat read %v, want %v", r.Epochs.Chats, read, tc.selectAll)
			}
		})
	}
}

// Every hit carries when its memory's first cited message was sent, whichever kind of candidate found it: the target
// chat's recent memories (a-recent), the words' (b-picnic) and the same people's (b-cara).
func TestEachHitCarriesWhenItsMemorysEvidenceWasSent(t *testing.T) {
	t.Parallel()
	f, tenants := control.Open(t), openTenants(t)
	fillSpace(t, f)
	remember(t, tenants, spaceMemories...)
	r, err := search.NewSearcher(f, tenants, time.Minute).Search(t.Context(), buildQuery("ana"))
	if err != nil {
		t.Fatal(err)
	}
	sent := map[string]time.Time{}
	for _, m := range spaceMemories {
		sent[m.id] = time.UnixMilli(m.sent)
	}
	if len(r.Hits) != 3 {
		t.Fatalf("hits %v, want three", listIDs(r.Hits))
	}
	for _, h := range r.Hits {
		if !h.SourceStart.Equal(sent[h.Memory]) {
			t.Errorf("hit %s sent at %v, want %v", h.Memory, h.SourceStart, sent[h.Memory])
		}
	}
}

// A file that misses the deadline is not counted as answered, and the search returns what the others found.
func TestSearchReportsTheFilesThatMissedTheDeadline(t *testing.T) {
	t.Parallel()
	f, tenants := control.Open(t), openTenants(t)
	fillSpace(t, f)
	remember(t, tenants, spaceMemories...)
	r, err := search.NewSearcher(f, tenants, 0).Search(t.Context(), buildQuery("ana"))
	if err != nil {
		t.Fatal(err)
	}
	if r.Asked != 2 || r.Answered != 0 || len(r.Hits) != 0 {
		t.Errorf("asked %d, %d answered, hits %v: want 2, 0 and none", r.Asked, r.Answered, listIDs(r.Hits))
	}
}

// A search is refused when authz refuses every chat: to one who is no member, and to a member once the Space is not
// paid for, which only Check knows; no file is read.
func TestSearchRefusesOneTheSpaceSharesNothingWith(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ actor, then string }{
		"no member":              {"zed", ""},
		"the Space not paid for": {"eve", "DELETE FROM entitlements"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, tenants := control.Open(t), openTenants(t)
			fillSpace(t, f)
			remember(t, tenants, spaceMemories...)
			if tc.then != "" {
				if err := f.Write(t.Context(), func(tx *sql.Tx) error {
					_, err := tx.ExecContext(t.Context(), tc.then)
					return err
				}); err != nil {
					t.Fatal(err)
				}
			}
			_, err := search.NewSearcher(f, tenants, time.Minute).Search(t.Context(), buildQuery(tc.actor))
			if connect.CodeOf(err) != connect.CodePermissionDenied || !errors.Is(err, authz.ErrNotShared) {
				t.Errorf("got %v, want PermissionDenied for %v", err, authz.ErrNotShared)
			}
		})
	}
}

// A memory deleted from its file leaves the index with it, and is found no more.
func TestADeletedMemoryIsFoundNoMore(t *testing.T) {
	t.Parallel()
	f, tenants := control.Open(t), openTenants(t)
	fillSpace(t, f)
	remember(t, tenants, spaceMemories...)
	file, release, err := tenants.Open(t.Context(), "bob")
	if err != nil {
		t.Fatal(err)
	}
	err = file.Write(t.Context(), func(tx *sql.Tx) error {
		return tenantdb.New(tx).DeleteMemories(context.Background(), []string{"b-picnic"})
	})
	if err := errors.Join(err, release()); err != nil {
		t.Fatal(err)
	}
	q := buildQuery("ana")
	q.People = nil
	r, err := search.NewSearcher(f, tenants, time.Minute).Search(t.Context(), q)
	if err != nil {
		t.Fatal(err)
	}
	if got := listIDs(r.Hits); !slices.Equal(got, []string{"a-recent"}) {
		t.Errorf("hits %v, want only ana's recent memory", got)
	}
}

// The target's recent memories come from every granted copy of its chat, each member's own: with ana's and bob's
// chats copies of one group, a query whose words and people match nothing finds the recent memories of both.
func TestTheTargetsRecentMemoriesComeFromEveryCopyOfItsChat(t *testing.T) {
	t.Parallel()
	f, tenants := control.Open(t), openTenants(t)
	fillSpace(t, f)
	remember(t, tenants, spaceMemories...)
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		// no product code but RegisterChats writes a registration
		if _, err := tx.ExecContext(t.Context(), "UPDATE chats SET canonical_id = 'group' WHERE chat_key IN (?, ?)",
			anas.Key, bobs.Key); err != nil {
			return err
		}
		return suggest.MarkReplyable(t.Context(), tx, anas, []string{"m1"})
	}); err != nil {
		t.Fatal(err)
	}
	q := buildQuery("ana")
	q.Target.Canonical, q.Words, q.People = "group", sensitive.NewText("Hello"), nil
	r, err := search.NewSearcher(f, tenants, time.Minute).Search(t.Context(), q)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := listIDs(r.Hits), []string{"b-cara", "b-picnic", "a-recent"}; !slices.Equal(got, want) {
		t.Errorf("hits %v, want %v", got, want)
	}
}
