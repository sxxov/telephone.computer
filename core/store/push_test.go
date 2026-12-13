package store

import (
	"database/sql"
	"errors"
	"slices"
	"strings"
	"testing"

	coredb "telephone.computer/core/store/gen"
)

// An account keeps the first push reference it is given, so a second registration that raced the first names the
// same one, and its token digest is what was last recorded; an account gone meanwhile keeps none.
func TestAnAccountKeepsItsFirstPushReference(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	ctx := t.Context()
	var account int64
	err := s.Write(ctx, func(q *coredb.Queries) (err error) {
		account, err = q.ReadAccount(ctx, coredb.ReadAccountParams{Network: testNetwork, LoginID: "login"})
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	first, second := strings.Repeat("a", 43), strings.Repeat("b", 43)
	for _, offered := range []string{first, second} {
		if kept, err := s.KeepPushReference(ctx, account, offered); err != nil || kept != first {
			t.Fatalf("KeepPushReference(%q) = %q, %v; want the first reference kept", offered, kept, err)
		}
	}
	if err := s.Write(ctx, func(q *coredb.Queries) error {
		return q.SetAccountPushTokenDigest(ctx, coredb.SetAccountPushTokenDigestParams{PushTokenDigest: "digest",
			ID: account})
	}); err != nil {
		t.Fatal(err)
	}
	got, err := s.ListPushAccounts(ctx)
	if want := []PushAccount{{ID: account, Reference: first, TokenDigest: "digest"}}; err != nil ||
		!slices.Equal(got, want) {
		t.Errorf("ListPushAccounts = %+v, %v; want %+v", got, err, want)
	}
	if _, err := s.KeepPushReference(ctx, account+1, second); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("KeepPushReference of no account = %v; want sql.ErrNoRows", err)
	}
}
