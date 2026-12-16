package ingest

import (
	"context"

	tenantdb "telephone.computer/server/store/tenant/gen"
	suggestdb "telephone.computer/server/suggest/gen"
	"telephone.computer/shared/sensitive"
)

// The binds of what the model wrote into the rows that keep it (proposal 0056): each is a consumer in lint.yml's
// encoders, so a memory's content and an option's text stay sensitive.Text up to the one insert, which takes a string
// as Text has no Value method, and neither server/chats nor server/suggest, which open the transactions, holds them
// as strings. Each runs one writing query on the handle its caller passes and returns only a wrapped error, since
// SQLite's may quote what it was bound.

// AddMemory inserts row into the tenant file db writes, its content bound from content.
func AddMemory(ctx context.Context, db *tenantdb.Queries, row tenantdb.AddMemoryParams, content sensitive.Text) error {
	row.Content = sensitive.RevealText(content)
	return sensitive.WrapErr(db.AddMemory(ctx, row))
}

// AddOption inserts row into control.db's suggestion cache, through db, its text bound from text.
func AddOption(ctx context.Context, db *suggestdb.Queries, row suggestdb.AddOptionParams, text sensitive.Text) error {
	row.Text = sensitive.RevealText(text)
	return sensitive.WrapErr(db.AddOption(ctx, row))
}
