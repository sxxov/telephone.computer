package verbs

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/internal/sqlcconfig"
	"telephone.computer/tools/lint"
)

// queryName matches the line that names a sqlc query, which sqlc makes a method of the database's Queries.
var queryName = regexp.MustCompile(`^--\s*name:\s*(\w+)\s+:\w+`)

// CheckQueries judges the name of each query in the files sqlc.yaml in root lists, as the analyzer judges a
// method's. A query's name is the name of the method sqlc generates, whose file the analyzer never judges. Each
// finding is keyed to the query file and the query's name.
func CheckQueries(root string) ([]baselines.Finding, error) {
	r, err := parseRule(lint.Lexicon, lint.Kept)
	if err != nil {
		return nil, err
	}
	return r.checkQueries(root)
}

func (r rule) checkQueries(root string) ([]baselines.Finding, error) {
	config, err := os.ReadFile(filepath.Join(root, "sqlc.yaml"))
	if err != nil {
		return nil, err
	}
	entries, err := sqlcconfig.Parse(config)
	if err != nil {
		return nil, fmt.Errorf("sqlc.yaml: %w", err)
	}
	var files []string
	for _, entry := range entries {
		for _, queries := range entry.Queries {
			found, err := listQueryFiles(root, queries)
			if err != nil {
				return nil, err
			}
			files = append(files, found...)
		}
	}
	var findings []baselines.Finding
	for _, file := range slices.Compact(slices.Sorted(slices.Values(files))) {
		found, err := r.checkQueryFile(root, file)
		if err != nil {
			return nil, err
		}
		findings = append(findings, found...)
	}
	return findings, nil
}

// listQueryFiles returns queries, a path sqlc.yaml lists, as the query files it names: itself, or the .sql files of
// the folder it is, slash-separated from root.
func listQueryFiles(root, queries string) ([]string, error) {
	info, err := os.Stat(filepath.Join(root, queries))
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return []string{path.Clean(queries)}, nil
	}
	matches, err := filepath.Glob(filepath.Join(root, queries, "*.sql"))
	if err != nil {
		return nil, err
	}
	files := make([]string, len(matches))
	for i, match := range matches {
		files[i] = path.Join(queries, filepath.Base(match))
	}
	return files, nil
}

func (r rule) checkQueryFile(root, file string) ([]baselines.Finding, error) {
	text, err := os.ReadFile(filepath.Join(root, file))
	if err != nil {
		return nil, err
	}
	var findings []baselines.Finding
	for i, line := range strings.Split(string(text), "\n") {
		match := queryName.FindStringSubmatch(line)
		if match == nil {
			continue
		}
		// A query answers a question through its rows, which sqlc types, so its result is not judged.
		if message := r.describeFault(match[1], false, nil); message != "" && !r.kept.holds(match[1], file) {
			findings = append(findings, baselines.Finding{
				Key:     baselines.Key{Rule: Analyzer.Name, File: file, Scope: match[1]},
				Pos:     fmt.Sprintf("%s:%d", file, i+1),
				Message: "query " + message,
			})
		}
	}
	return findings, nil
}
