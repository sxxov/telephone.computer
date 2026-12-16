package search_test

import (
	"database/sql"
	"errors"
	"slices"
	"testing"
	"time"

	"telephone.computer/server/search"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/shared/sensitive"
)

// A generation whose search reads bob's chat after a delete of its memory began, and before the delete's tenant
// transaction commits, finds the memory; its write is refused both before the delete finishes and after.
func TestAGenerationStartingDuringAMemoryDeleteCannotCacheIt(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	file, tenants := control.Open(t), openTenants(t)
	fillSpace(t, file)
	remember(t, tenants, spaceMemories...)
	var deleting suggest.InvalidationInFlight
	if err := file.Write(ctx, func(tx *sql.Tx) (err error) {
		deleting, err = suggest.BeginInvalidation(ctx, tx, suggest.Invalidation{Chat: bobs, Memories: true})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	query := buildQuery("ana")
	found, err := search.NewSearcher(file, tenants, time.Minute).Search(ctx, query)
	if err != nil {
		t.Fatal(err)
	}
	if found.Epochs.Chats[bobs] != 1 || !slices.Contains(listIDs(found.Hits), "b-picnic") {
		t.Fatal("search did not see both the committed epoch and the old memory")
	}
	tenant, release, err := tenants.Open(ctx, bobs.Owner)
	if err != nil {
		t.Fatal(err)
	}
	err = tenant.Erase(ctx, func(tx *sql.Tx) error {
		return tenantdb.New(tx).DeleteMemories(ctx, []string{"b-picnic"})
	})
	if err := errors.Join(err, release()); err != nil {
		t.Fatal(err)
	}
	citation := suggest.Dependency{Chat: bobs, Memory: "b-picnic"}
	entry := suggest.Entry{Key: suggest.Key{Space: query.Space, Target: query.Target, Model: "m", Prompt: "p"},
		TargetChat: anas, Generation: time.Now(), Epochs: found.Epochs, Dependencies: []suggest.Dependency{citation},
		Options: []suggest.Option{{Text: sensitive.NewText("A synthetic option"), Memories: []suggest.Dependency{citation}}}}
	put := func() (wrote bool) {
		if err := file.Write(ctx, func(tx *sql.Tx) (err error) {
			wrote, err = suggest.Put(ctx, tx, query.Actor, entry, time.Now())
			return err
		}); err != nil {
			t.Fatal(err)
		}
		return wrote
	}
	if put() {
		t.Fatal("Put accepted a memory deleted after search read the bumped epoch")
	}
	if _, err := suggest.FinishInvalidation(ctx, file, deleting, suggest.Deleted); err != nil {
		t.Fatal(err)
	}
	if put() {
		t.Fatal("Put accepted a memory deleted after search read the bumped epoch, once the delete finished")
	}
}
