package store

import (
	"context"

	coredb "telephone.computer/core/store/gen"
)

// PushAccount is an account as its push registration with our server sees it.
type PushAccount struct {
	ID int64
	// Reference names the account's push channel to our server, "" before its first registration mints one.
	Reference string
	// TokenDigest is the digest of the gateway token the account's endpoint was last given for, "" before the first.
	TokenDigest string
}

// ListPushAccounts returns every account row, in one read, as its push registration sees it.
func (s *Store) ListPushAccounts(ctx context.Context) ([]PushAccount, error) {
	var rows []coredb.ListPushAccountsRow
	err := s.Read(ctx, func(q *coredb.Queries) (err error) {
		rows, err = q.ListPushAccounts(ctx)
		return err
	})
	accounts := make([]PushAccount, len(rows))
	for i, r := range rows {
		accounts[i] = PushAccount{ID: r.ID, Reference: r.PushReference.String, TokenDigest: r.PushTokenDigest}
	}
	return accounts, err
}

// KeepPushReference gives the account reference unless it holds one already, and returns the one it holds, so two
// registrations never give one account two. An account deleted meanwhile fails with sql.ErrNoRows.
func (s *Store) KeepPushReference(ctx context.Context, account int64, reference string) (kept string, err error) {
	err = s.Write(ctx, func(q *coredb.Queries) (err error) {
		kept, err = q.KeepAccountPushReference(ctx, coredb.KeepAccountPushReferenceParams{Reference: reference,
			ID: account})
		return err
	})
	return kept, err
}

// SetPushTokenDigest records that the account's endpoint was given for the token whose digest is tokenDigest. An
// account deleted meanwhile changes nothing.
func (s *Store) SetPushTokenDigest(ctx context.Context, account int64, tokenDigest string) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		return q.SetAccountPushTokenDigest(ctx, coredb.SetAccountPushTokenDigestParams{PushTokenDigest: tokenDigest,
			ID: account})
	})
}
