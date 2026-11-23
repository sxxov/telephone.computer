package sqlcconfig

import (
	"os"
	"path"
	"path/filepath"
	"regexp"
)

// QueryHeader matches a query's header in a sqlc queries file, whose first group is the name sqlc gives the query's
// method.
var QueryHeader = regexp.MustCompile(`(?m)^--\s*name:\s*(\w+)\s+:\w+`)

// ListQueryFiles returns the queries files an entry's Queries path names, slash-separated from root: the path itself
// when it is a file, or each .sql file of the folder it is, as sqlc reads one.
func ListQueryFiles(root, queries string) ([]string, error) {
	info, err := os.Stat(filepath.Join(root, filepath.FromSlash(queries)))
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return []string{path.Clean(queries)}, nil
	}
	matches, err := filepath.Glob(filepath.Join(root, filepath.FromSlash(queries), "*.sql"))
	if err != nil {
		return nil, err
	}
	files := make([]string, len(matches))
	for i, match := range matches {
		files[i] = path.Join(queries, filepath.Base(match))
	}
	return files, nil
}
