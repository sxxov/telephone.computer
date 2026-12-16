// Package chats is outside the content path: it may take the tenant queries, never the suggestion cache's, which are
// server/suggest's.
package chats

import (
	tenantdb "telephone.computer/server/store/tenant/gen"
	suggestdb "telephone.computer/server/suggest/gen" // want "depguard: import 'telephone.computer/server/suggest/gen' is not allowed from list 'suggest-queries'"
)

var (
	_ tenantdb.Queries
	_ suggestdb.Queries
)
