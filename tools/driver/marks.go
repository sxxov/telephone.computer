package driver

import (
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"telephone.computer/tools/baselines"
)

// Marks are a fixture's inline expectations: at each file:line, the file relative to the fixture's root and
// slash-separated, the pattern that the message of a finding there must match.
type Marks map[string]*regexp.Regexp

// SlashWant and HashWant are the marks of fixtures whose comments start with // (Go, Swift) and # (TOML, YAML): a line
// holding // want "pattern" or # want "pattern" expects a finding whose message matches the pattern.
var (
	SlashWant = regexp.MustCompile(`// want "([^"]*)"`)
	HashWant  = regexp.MustCompile(`# want "([^"]*)"`)
)

// ReadMarks reads the marks in the files under root whose names end in ext. A line that mark matches expects one
// finding, whose message matches the mark's first group, read as a regular expression. A file the build would leave
// out counts like any other.
func ReadMarks(root, ext string, mark *regexp.Regexp) (Marks, error) {
	marks := Marks{}
	err := filepath.WalkDir(root, func(file string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.HasSuffix(file, ext) {
			return err
		}
		data, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, file)
		if err != nil {
			return err
		}
		for i, line := range strings.Split(string(data), "\n") {
			m := mark.FindStringSubmatch(line)
			if m == nil {
				continue
			}
			at := filepath.ToSlash(rel) + ":" + strconv.Itoa(i+1)
			if marks[at], err = regexp.Compile(m[1]); err != nil {
				return fmt.Errorf("%s: %w", at, err)
			}
		}
		return nil
	})
	return marks, err
}

// Compare returns how findings differ from the marks: a finding with no mark at its line or one that does not match
// it, and a mark that no finding met. A finding's Pos is file:line or file:line:column, the file as in the marks.
func (m Marks) Compare(findings []baselines.Finding) []string {
	open := maps.Clone(m)
	var problems []string
	for _, finding := range findings {
		at := finding.Pos
		if strings.Count(at, ":") > 1 {
			at = at[:strings.LastIndex(at, ":")]
		}
		pattern, ok := m[at]
		switch {
		case !ok:
			problems = append(problems, fmt.Sprintf("%s: unexpected finding: %s", finding.Pos, finding.Message))
		case !pattern.MatchString(finding.Message):
			problems = append(problems, fmt.Sprintf("%s: %q does not match `%s`", finding.Pos, finding.Message, pattern))
		}
		delete(open, at)
	}
	for _, at := range slices.Sorted(maps.Keys(open)) {
		problems = append(problems, fmt.Sprintf("%s: no finding matching `%s`", at, open[at]))
	}
	return problems
}
