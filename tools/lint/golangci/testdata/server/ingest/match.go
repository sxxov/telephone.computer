package ingest

import tenantdb "telephone.computer/server/store/tenant/gen"

// match.go runs Space search's one MATCH step, so it takes the tenant queries (proposal 0024).
var _ tenantdb.Queries
