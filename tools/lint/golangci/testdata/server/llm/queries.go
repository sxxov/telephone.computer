package llm

import (
	tenantdb "telephone.computer/server/store/tenant/gen" // want "depguard: import 'telephone.computer/server/store/tenant/gen' is not allowed from list 'tenant-queries'"
	suggestdb "telephone.computer/server/suggest/gen"     // want "depguard: import 'telephone.computer/server/suggest/gen' is not allowed from list 'suggest-queries'"
)

// The content-path list allows the tenant and suggestion queries for ingest's binds alone, never llm's.
var (
	_ tenantdb.Queries
	_ suggestdb.Queries
)
