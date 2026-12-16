package ingest

import (
	tenantdb "telephone.computer/server/store/tenant/gen"
	suggestdb "telephone.computer/server/suggest/gen"
)

// add.go binds what the model wrote into its row, so it alone takes both queries (proposal 0056).
var (
	_ tenantdb.Queries
	_ suggestdb.Queries
)
