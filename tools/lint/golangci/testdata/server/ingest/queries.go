package ingest

import (
	tenantdb "telephone.computer/server/store/tenant/gen" // want "depguard: import 'telephone.computer/server/store/tenant/gen' is not allowed from list 'tenant-queries'"
	suggestdb "telephone.computer/server/suggest/gen"     // want "depguard: import 'telephone.computer/server/suggest/gen' is not allowed from list 'suggest-queries'"
)

// Outside match.go and add.go, ingest takes neither the tenant nor the suggestion queries.
var (
	_ tenantdb.Queries
	_ suggestdb.Queries
)
