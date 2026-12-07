package verbs

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/sqlc"
	"telephone.computer/tools/lint"
)

// CheckQueries judges each sqlc query's name as a method's: sqlc makes it the name of a method of the database's
// Queries, in a generated file the analyzer never judges.
func CheckQueries(root string) ([]findings.Finding, error) {
	r, err := parseRule(lint.LexiconText, scope.Lint.Analyzers["verbs"])
	if err != nil {
		return nil, err
	}
	return r.checkQueries(root)
}

func (r rule) checkQueries(root string) ([]findings.Finding, error) {
	config, err := os.ReadFile(filepath.Join(root, "sqlc.yaml"))
	if err != nil {
		return nil, err
	}
	entries, err := sqlc.Parse(config)
	if err != nil {
		return nil, fmt.Errorf("sqlc.yaml: %w", err)
	}
	var files []string
	for _, entry := range entries {
		for _, queries := range entry.Queries {
			found, err := sqlc.ListQueryFiles(root, queries)
			if err != nil {
				return nil, err
			}
			files = append(files, found...)
		}
	}
	var all []findings.Finding
	for _, file := range slices.Compact(slices.Sorted(slices.Values(files))) {
		found, err := r.checkQueryFile(root, file)
		if err != nil {
			return nil, err
		}
		all = append(all, found...)
	}
	return all, nil
}

func (r rule) checkQueryFile(root, file string) ([]findings.Finding, error) {
	text, err := os.ReadFile(filepath.Join(root, file))
	if err != nil {
		return nil, err
	}
	var found []findings.Finding
	for i, line := range strings.Split(string(text), "\n") {
		match := sqlc.QueryHeader.FindStringSubmatch(line)
		if match == nil {
			continue
		}
		// A query answers a question through its rows, which sqlc types, so its result is not judged.
		if message := r.describeFault(match[1], true, nil); message != "" && !r.kept.Keeps(match[1], file) {
			found = append(found, findings.Finding{
				Rule:    Analyzer.Name,
				Pos:     fmt.Sprintf("%s:%d", file, i+1),
				Message: "query " + message,
			})
		}
	}
	return found, nil
}
