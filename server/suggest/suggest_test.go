package suggest_test

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/harness/handler"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/sensitive"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

const family = "space-family"

// member is the member of family who reads and writes its rows: ana, whose chat and bob's are assigned there.
const member = "ana"

var (
	anas      = suggest.Chat{Owner: "ana", Key: "chat-ana"}
	bobs      = suggest.Chat{Owner: "bob", Key: "chat-bob"}
	bobsOther = suggest.Chat{Owner: "bob", Key: "chat-bob-other"}
)

// addFamily adds family to control.db, paid for with no end: ana owns it, bob is a member, and each assigned their chat
// there, so it shares anas and bobs, and not bobsOther, with both.
func addFamily(t *testing.T, f *database.File) {
	writeControl(t, f, func(tx *sql.Tx) error {
		ctx, q := t.Context(), controldb.New(tx)
		if err := q.AddSpace(ctx, controldb.AddSpaceParams{ID: family, Name: "Family",
			Plan: apiv1.Plan_PLAN_TEAM, Color: apiv1.SpaceColor_SPACE_COLOR_BLUE}); err != nil {
			return err
		}
		for i, c := range []suggest.Chat{anas, bobs} {
			if err := q.AddUser(ctx, controldb.AddUserParams{ID: c.Owner, Provider: apiv1.Provider_PROVIDER_DEV,
				Subject: c.Owner, CreatedAt: 1}); err != nil {
				return err
			}
			role := apiv1.Role_ROLE_MEMBER
			if i == 0 {
				role = apiv1.Role_ROLE_OWNER
			}
			if err := handler.AddMember(ctx, tx, family, c.Owner, role, int64(i)); err != nil {
				return err
			}
			if err := handler.AssignChat(ctx, tx, family, c.Owner, c.Key, 1); err != nil {
				return err
			}
		}
		return q.GrantEntitlement(ctx, family)
	})
}

// group is the canonical id of the group whose copies are anas and bobs.
const group = "group-picnic"

var key = suggest.Key{Space: family, Target: suggest.Target{Canonical: group, Message: "m1"}, Model: "m", Prompt: "p"}

// searched are the epochs a search of family read before anything moved.
var searched = suggest.Epochs{Chats: map[suggest.Chat]int64{anas: 0, bobs: 0}}

// picnic is the memory of bob's chat every option cites.
var picnic = suggest.Dependency{Chat: bobs, Memory: "b-picnic"}

// buildEntry is a generation's write of one option, begun at began, asked from ana's copy of the group, from a memory
// of bob's chat.
func buildEntry(text string, began int64, epochs suggest.Epochs) suggest.Entry {
	return suggest.Entry{Key: key, TargetChat: anas, Generation: time.UnixMilli(began), Epochs: epochs,
		Dependencies: []suggest.Dependency{picnic},
		Options:      []suggest.Option{{Text: sensitive.NewText(text), Memories: []suggest.Dependency{picnic}}}}
}

func writeControl(t *testing.T, f *database.File, fn func(*sql.Tx) error) {
	if err := f.Write(t.Context(), fn); err != nil {
		t.Fatal(err)
	}
}

// markTarget flags key's target and the group's other test target, m2, as a member's window classifying them as
// needing a reply does: only a flagged target is answered, so only one is read for or invalidated. bob's chat must be
// registered as a copy of the group first.
func markTarget(t *testing.T, f *database.File) {
	writeControl(t, f, func(tx *sql.Tx) error {
		return suggest.MarkReplyable(t.Context(), tx, bobs, []string{key.Target.Message, "m2"})
	})
}

// readTexts is the key's options while its row is valid, nil on a miss.
func readTexts(t *testing.T, f *database.File) []string {
	return readTargetTexts(t, f, key)
}

// readTargetTexts is k's options while its row is valid, nil on a miss.
func readTargetTexts(t *testing.T, f *database.File, k suggest.Key) []string {
	var texts []string
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		options, ok, err := suggest.Find(t.Context(), tx, member, k)
		if !ok || err != nil {
			return err
		}
		texts, err = listRowTexts(tx, k, len(options))
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return texts
}

// listRowTexts is the texts k's row binds, read past Find, which answers each as a sensitive.Text no test here may
// reveal: as many as Find found, in order.
func listRowTexts(tx *sql.Tx, k suggest.Key, found int) (texts []string, err error) {
	rows, err := tx.Query(`SELECT o.text FROM suggestion_options AS o JOIN suggestion_cache AS c ON c.id = o.cache_id
		WHERE c.space_id = ? AND c.canonical_id = ? AND c.message_id = ? AND c.model = ? AND c.prompt = ?
		ORDER BY o.position`, k.Space, k.Target.Canonical, k.Target.Message, k.Model, k.Prompt)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	texts = []string{}
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err != nil {
			return nil, err
		}
		texts = append(texts, text)
	}
	if err := rows.Err(); err != nil || len(texts) != found {
		return nil, errors.Join(err, fmt.Errorf("the row binds %d texts, Find found %d", len(texts), found))
	}
	return texts, nil
}

// A row stands until an epoch it recorded moves: its dependency's chat epoch or its target's rev, which an invalidation
// moves. A write is conditional on the epochs its search read, so one racing a move writes nothing; a write keeps the
// newer generation's row; and a restore's expiry empties what was written before it.
func TestTheCacheServesARowOnlyWhileItsEpochsHold(t *testing.T) {
	t.Parallel()
	bumpChat := func(f *database.File) { invalidate(t, f, suggest.Invalidation{Chat: bobs, Memories: true}) }
	bumpTarget := func(f *database.File) {
		invalidate(t, f, suggest.Invalidation{Chat: bobs, Messages: []string{key.Target.Message}})
	}
	unrelated := func(f *database.File) { invalidate(t, f, suggest.Invalidation{Chat: bobsOther, Memories: true}) }
	for name, tc := range map[string]struct {
		before, after func(*database.File)
		entries       []suggest.Entry
		want          []string
	}{
		"as written":                         {nil, nil, []suggest.Entry{buildEntry("yes", 1, searched)}, []string{"yes"}},
		"another chat moved":                 {nil, unrelated, []suggest.Entry{buildEntry("yes", 1, searched)}, []string{"yes"}},
		"its dependency's chat moved":        {nil, bumpChat, []suggest.Entry{buildEntry("yes", 1, searched)}, nil},
		"its target replied to":              {nil, bumpTarget, []suggest.Entry{buildEntry("yes", 1, searched)}, nil},
		"a chat moved after the search read": {bumpChat, nil, []suggest.Entry{buildEntry("yes", 1, searched)}, nil},
		"a reply after the search read":      {bumpTarget, nil, []suggest.Entry{buildEntry("yes", 1, searched)}, nil},
		"a dependency the search never read": {nil, nil, []suggest.Entry{buildEntry("yes", 1,
			suggest.Epochs{Chats: map[suggest.Chat]int64{anas: 0}})}, nil},
		"a newer generation replaces": {nil, nil, []suggest.Entry{buildEntry("old", 1, searched), buildEntry("new", 2, searched)},
			[]string{"new"}},
		"an older generation leaves the newer": {nil, nil, []suggest.Entry{buildEntry("new", 2, searched),
			buildEntry("old", 1, searched)}, []string{"new"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			if tc.before != nil {
				tc.before(f)
			}
			var wrote bool
			for _, e := range tc.entries {
				writeControl(t, f, func(tx *sql.Tx) (err error) {
					wrote, err = suggest.Put(t.Context(), tx, member, e, time.UnixMilli(10))
					return err
				})
			}
			// The last write lands only if its epochs held and no newer generation's row is there.
			if want := tc.before == nil && name != "a dependency the search never read" &&
				name != "an older generation leaves the newer"; wrote != want {
				t.Errorf("the last write wrote %v, want %v", wrote, want)
			}
			if tc.after != nil {
				tc.after(f)
			}
			if got := readTexts(t, f); !slices.Equal(got, tc.want) {
				t.Errorf("options %q, want %q", got, tc.want)
			}
		})
	}
}

// At boot, the rows written before the last restore began are deleted, and those written since stay; with no restore,
// none goes.
func TestARestoreEmptiesWhatWasWrittenBeforeIt(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		restored time.Time
		want     []string
	}{
		"no restore":                 {time.Time{}, []string{"yes"}},
		"a restore after the write":  {time.UnixMilli(11), nil},
		"a restore before the write": {time.UnixMilli(10), []string{"yes"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			writeControl(t, f, func(tx *sql.Tx) error {
				_, err := suggest.Put(t.Context(), tx, member, buildEntry("yes", 1, searched), time.UnixMilli(10))
				return err
			})
			if _, err := suggest.Expire(t.Context(), f, tc.restored); err != nil {
				t.Fatal(err)
			}
			if got := readTexts(t, f); !slices.Equal(got, tc.want) {
				t.Errorf("options %q, want %q", got, tc.want)
			}
		})
	}
}

// register registers each owner's chat in control.db, its owner signed up first, as a copy of the canonical chat
// copies names it by.
func register(t *testing.T, f *database.File, copies map[suggest.Chat]string) {
	writeControl(t, f, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		for c, canonical := range copies {
			if err := q.AddUser(t.Context(), controldb.AddUserParams{ID: c.Owner, Provider: apiv1.Provider_PROVIDER_DEV,
				Subject: c.Owner, CreatedAt: 1}); err != nil {
				return err
			}
			if err := q.RegisterChat(t.Context(), controldb.RegisterChatParams{OwnerID: c.Owner, ChatKey: c.Key,
				CanonicalID: canonical, RegisteredAt: 1}); err != nil {
				return err
			}
		}
		return nil
	})
}

// Each member's copy of one group names one target, so a row written through one member's copy is the row every
// other member's finds, with the memories its options cite; another conversation's copy misses, and a chat never
// registered names no target.
func TestEveryMembersCopyOfAGroupAnswersOneTarget(t *testing.T) {
	t.Parallel()
	carls, dans := suggest.Chat{Owner: "carl", Key: "chat-carl"}, suggest.Chat{Owner: "dan", Key: "chat-dan"}
	f := control.Open(t)
	addFamily(t, f)
	register(t, f, map[suggest.Chat]string{anas: group, bobs: group, carls: "group-other"})
	targets := map[suggest.Chat]suggest.Key{}
	var copies []suggest.Chat
	if err := f.Read(t.Context(), func(tx *sql.Tx) (err error) {
		for _, c := range []suggest.Chat{anas, bobs, carls, dans} {
			canonical, ok, err := suggest.ReadCanonical(t.Context(), tx, c)
			if err != nil {
				return err
			}
			if ok {
				targets[c] = suggest.Key{Space: family, Target: suggest.Target{Canonical: canonical, Message: "m1"},
					Model: key.Model, Prompt: key.Prompt}
			}
		}
		copies, err = suggest.ListCopies(t.Context(), tx, group)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if _, ok := targets[dans]; ok || len(targets) != 3 {
		t.Fatalf("targets %v; want one for each registered chat, and none for dan's", targets)
	}
	slices.SortFunc(copies, func(a, b suggest.Chat) int { return strings.Compare(a.Owner, b.Owner) })
	if want := []suggest.Chat{anas, bobs}; !slices.Equal(copies, want) {
		t.Errorf("the group's copies %v, want %v", copies, want)
	}
	entry := buildEntry("yes", 1, searched)
	entry.Key = targets[anas]
	writeControl(t, f, func(tx *sql.Tx) error {
		_, err := suggest.Put(t.Context(), tx, member, entry, time.UnixMilli(10))
		return err
	})
	if got := readTargetTexts(t, f, targets[bobs]); !slices.Equal(got, []string{"yes"}) {
		t.Errorf("bob's copy finds %q, want ana's write", got)
	}
	if got := readTargetTexts(t, f, targets[carls]); got != nil {
		t.Errorf("another conversation's copy finds %q, want a miss", got)
	}
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		options, _, err := suggest.Find(t.Context(), tx, member, targets[bobs])
		if err == nil && (len(options) != 1 || !slices.Equal(options[0].Memories, []suggest.Dependency{picnic})) {
			t.Errorf("options %v; want one citing %v", options, picnic)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

// An option citing a memory its row does not depend on is never written, since the row would stay valid after that
// memory's chat moved.
func TestAnOptionCitesOnlyItsRowsDependencies(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	addFamily(t, f)
	entry := buildEntry("yes", 1, searched)
	entry.Options[0].Memories = append(entry.Options[0].Memories, suggest.Dependency{Chat: anas, Memory: "a-other"})
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := suggest.Put(t.Context(), tx, member, entry, time.UnixMilli(10))
		return err
	}); err == nil {
		t.Error("an option citing a memory outside its row's dependencies was written")
	}
	if got := readTexts(t, f); got != nil {
		t.Errorf("options %q, want none", got)
	}
}

// The ways family's sharing of bob's chat is taken away, as a revoking write or a deletion leaves control.db: his chat's
// assignment gone, his membership gone with his assignments, or his account gone with his memberships. Fixtures, since
// only authz writes them.
var (
	unassignBobs = func(tx *sql.Tx) error {
		_, err := tx.Exec("DELETE FROM space_assignments WHERE space_id = ? AND owner_id = ? AND chat_key = ?",
			family, bobs.Owner, bobs.Key)
		return err
	}
	removeBob = func(tx *sql.Tx) error {
		_, err := tx.Exec("DELETE FROM space_members WHERE space_id = ? AND user_id = ?", family, bobs.Owner)
		return err
	}
	eraseBob = func(tx *sql.Tx) error {
		_, err := tx.Exec("DELETE FROM users WHERE id = ?", bobs.Owner)
		return err
	}
)

// findAs is k's options to actor while its row is valid and shared with them, nil on a miss.
func findAs(t *testing.T, f *database.File, actor string, k suggest.Key) []string {
	var texts []string
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		options, ok, err := suggest.Find(t.Context(), tx, actor, k)
		if !ok || err != nil {
			return err
		}
		texts, err = listRowTexts(tx, k, len(options))
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return texts
}

// A row is served to a member only while family shares every chat its options came from with them, decided in the
// transaction that reads it: the next Find after an unassign, a departure or an account's deletion misses, with no
// write to the row; and one who is no member never finds it.
func TestARowIsServedOnlyWhileItsChatsAreShared(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		revoke func(*sql.Tx) error
		actor  string
		want   []string
	}{
		"as written":                                  {nil, member, []string{"yes"}},
		"to its chat's owner":                         {nil, bobs.Owner, []string{"yes"}},
		"to one who is no member":                     {nil, "eve", nil},
		"once its chat is unassigned":                 {unassignBobs, member, nil},
		"once its chat's owner left":                  {removeBob, member, nil},
		"once its chat's owner deleted their account": {eraseBob, member, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			if !put(t, f, buildEntry("yes", 1, readEpochs(t, f, key))) {
				t.Fatal("the row was not written")
			}
			if tc.revoke != nil {
				writeControl(t, f, tc.revoke)
			}
			if got := findAs(t, f, tc.actor, key); !slices.Equal(got, tc.want) {
				t.Errorf("%s finds %q; want %q", tc.actor, got, tc.want)
			}
			if n := countRows(t, f); n != 1 {
				t.Errorf("the cache holds %d rows; want the row, which Find never writes", n)
			}
		})
	}
}

// A Put whose search was granted bob's chat writes nothing once family no longer shares it with the writer, whatever
// took it away between the search and the write, and nothing for one who is no member, even with no dependency.
func TestAPutWritesNothingTheSpaceNoLongerShares(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		revoke func(*sql.Tx) error
		actor  string
		none   bool
	}{
		"its chat unassigned after the search":                    {unassignBobs, member, false},
		"its chat's owner left after the search":                  {removeBob, member, false},
		"its chat's owner deleted their account after the search": {eraseBob, member, false},
		"written by one who is no member":                         {nil, "eve", false},
		"of no memory, by one who is no member":                   {nil, "eve", true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			entry := buildEntry("yes", 1, readEpochs(t, f, key))
			if tc.none {
				entry.Dependencies, entry.Options[0].Memories = nil, nil
			}
			if tc.revoke != nil {
				writeControl(t, f, tc.revoke)
			}
			var wrote bool
			writeControl(t, f, func(tx *sql.Tx) (err error) {
				wrote, err = suggest.Put(t.Context(), tx, tc.actor, entry, time.UnixMilli(10))
				return err
			})
			if wrote || countRows(t, f) != 0 {
				t.Errorf("Put wrote %v, leaving %d rows; want nothing written", wrote, countRows(t, f))
			}
		})
	}
}

// A paid period's end refuses family's row on the next Find, and every Put from then on, with no write at the lapse:
// the decision reads the clock.
func TestALapsedSpacesRowIsRefusedFromItsEnd(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := control.Open(t)
		addFamily(t, f)
		register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
		markTarget(t, f)
		ends := time.Now().Add(time.Hour)
		if err := handler.PayUntil(t.Context(), f, family, ends); err != nil {
			t.Fatal(err)
		}
		epochs := readEpochs(t, f, key)
		if !put(t, f, buildEntry("yes", 1, epochs)) {
			t.Fatal("the row was not written while family was paid for")
		}
		time.Sleep(time.Until(ends.Add(-time.Millisecond)))
		if got := findAs(t, f, member, key); !slices.Equal(got, []string{"yes"}) {
			t.Errorf("a millisecond before the end, ana finds %q; want the row", got)
		}
		time.Sleep(time.Millisecond)
		if got := findAs(t, f, member, key); got != nil {
			t.Errorf("at the end, ana finds %q; want a miss", got)
		}
		if put(t, f, buildEntry("newer", 2, epochs)) {
			t.Error("a Put after the end wrote")
		}
	})
}

// buildAskedEntry is a generation's write of one option, asked from bob's copy of the group, whose answer showed no
// memory: the row depends on bob's chat alone, the one its target and bundle were read from.
func buildAskedEntry(epochs suggest.Epochs) suggest.Entry {
	return suggest.Entry{Key: key, TargetChat: bobs, Generation: time.UnixMilli(1), Epochs: epochs,
		Options: []suggest.Option{{Text: sensitive.NewText("yes")}}}
}

// A row depends on the chat its target was read from as on a memory's chat, though its answer showed no memory: once
// that chat is unassigned the next Find misses, an invalidation of it (a delete of a message the options were written
// from) makes the row stale and its finish deletes the row, and a revocation of it deletes the row.
func TestARowDependsOnTheChatItsTargetWasReadFrom(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		change func(t *testing.T, f *database.File)
		want   []string
		rows   int
	}{
		"as written": {nil, []string{"yes"}, 1},
		"once its chat is unassigned": {func(t *testing.T, f *database.File) { writeControl(t, f, unassignBobs) },
			nil, 1},
		"once its chat is invalidated": {func(t *testing.T, f *database.File) {
			invalidate(t, f, suggest.Invalidation{Chat: bobs, Memories: true})
		}, nil, 0},
		"once its chat's sharing is revoked": {func(t *testing.T, f *database.File) {
			writeControl(t, f, func(tx *sql.Tx) error {
				if err := unassignBobs(tx); err != nil {
					return err
				}
				return suggest.ForgetUnshared(t.Context(), tx, family, bobs.Owner)
			})
		}, nil, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			if !put(t, f, buildAskedEntry(readEpochs(t, f, key))) {
				t.Fatal("the row was not written")
			}
			if tc.change != nil {
				tc.change(t, f)
			}
			if got := findAs(t, f, member, key); !slices.Equal(got, tc.want) {
				t.Errorf("ana finds %q; want %q", got, tc.want)
			}
			if n := countRows(t, f); n != tc.rows {
				t.Errorf("the cache holds %d rows; want %d", n, tc.rows)
			}
		})
	}
}

// CheckEntry passes an entry whose epochs and grants still hold, and writes nothing; it refuses the same entry once a
// chat a memory came from is unassigned or invalidated after the read, and one read while an invalidation of that chat
// was in flight.
func TestACheckPassesOnlyWhatStillHoldsAndWritesNothing(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		// before runs before the entry's epochs are read, after once they are.
		before, after func(t *testing.T, f *database.File)
		want          bool
	}{
		"as read": {want: true},
		"its memory's chat unassigned after the read": {after: func(t *testing.T, f *database.File) {
			writeControl(t, f, unassignBobs)
		}},
		"its memory's chat invalidated after the read": {after: func(t *testing.T, f *database.File) {
			invalidate(t, f, suggest.Invalidation{Chat: bobs, Memories: true})
		}},
		"read while an invalidation of its memory's chat was in flight": {before: func(t *testing.T, f *database.File) {
			begin(t, f, suggest.Invalidation{Chat: bobs, Memories: true})
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			if tc.before != nil {
				tc.before(t, f)
			}
			entry := buildEntry("yes", 1, readEpochs(t, f, key))
			if tc.after != nil {
				tc.after(t, f)
			}
			var passed bool
			writeControl(t, f, func(tx *sql.Tx) (err error) {
				passed, err = suggest.CheckEntry(t.Context(), tx, member, entry)
				return err
			})
			if passed != tc.want || countRows(t, f) != 0 {
				t.Errorf("the check passed %v, leaving %d rows; want %v, with none", passed, countRows(t, f), tc.want)
			}
		})
	}
}

// A Put writes nothing once the chat its target was read from is unassigned or its epoch moved after the read, though
// its answer showed no memory, nor with no such chat, which no Space shares.
func TestAPutChecksTheChatItsTargetWasReadFrom(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		change func(t *testing.T, f *database.File)
		noChat bool
	}{
		"its chat unassigned after the read": {change: func(t *testing.T, f *database.File) {
			writeControl(t, f, unassignBobs)
		}},
		"its chat invalidated after the read": {change: func(t *testing.T, f *database.File) {
			invalidate(t, f, suggest.Invalidation{Chat: bobs, Memories: true})
		}},
		"no chat named": {noChat: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := control.Open(t)
			addFamily(t, f)
			register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
			markTarget(t, f)
			entry := buildAskedEntry(readEpochs(t, f, key))
			if tc.noChat {
				entry.TargetChat = suggest.Chat{}
			}
			if tc.change != nil {
				tc.change(t, f)
			}
			var wrote bool
			err := f.Write(t.Context(), func(tx *sql.Tx) (err error) {
				wrote, err = suggest.Put(t.Context(), tx, member, entry, time.UnixMilli(10))
				return err
			})
			if wrote || err != nil || countRows(t, f) != 0 {
				t.Errorf("Put wrote %v, %v, leaving %d rows; want nothing written, with no error", wrote, err,
					countRows(t, f))
			}
		})
	}
}
