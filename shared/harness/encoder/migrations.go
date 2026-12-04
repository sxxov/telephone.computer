package encoder

import (
	"fmt"
	"io/fs"
	"testing"
	"testing/fstest"
)

// CopyMigrations copies a store's migrations through last, then adds one migration per format in formats that asks
// the store's search_rebuild row for it, in order, as a shipped format migration would.
func CopyMigrations(t testing.TB, migrations fs.FS, last string, formats ...int64) fstest.MapFS {
	copied := fstest.MapFS{}
	names, err := fs.Glob(migrations, "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		if name <= last {
			body, err := fs.ReadFile(migrations, name)
			if err != nil {
				t.Fatal(err)
			}
			copied[name] = &fstest.MapFile{Data: body}
		}
	}
	for i, format := range formats {
		request := fmt.Sprintf("UPDATE search_rebuild SET desired = %d;", format)
		copied[fmt.Sprintf("%04d_request_search_%d.sql", 9000+i, format)] = &fstest.MapFile{Data: []byte(request)}
	}
	return copied
}
