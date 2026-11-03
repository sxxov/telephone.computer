package memories

import "telephone.computer/shared/sqlitetest" // want `only tests may import telephone.computer/shared/sqlitetest: the harness decodes fixture files unchecked`

var _ = sqlitetest.Name
