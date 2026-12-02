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

	"telephone.computer/tools/internal/baselines"
)

// Marks are a fixture's inline expectations: at each file:line, the file relative to the fixture's root and
// slash-separated, the patterns that the messages of the findings there must match, one finding to each.
type Marks map[string][]*regexp.Regexp

// SlashMark and HashMark are the marks of fixtures whose comments start with // (Go, Swift) and # (TOML, YAML): a line
// holding // want "pattern" or # want "pattern" expects a finding whose message matches the pattern. A line that
// expects two findings holds two marks: // want "one" // want "two".
var (
	SlashMark = regexp.MustCompile(`// want "([^"]*)"`)
	HashMark  = regexp.MustCompile(`# want "([^"]*)"`)
)

// ReadMarks reads the marks in the files under root whose names end in ext. Each match of mark on a line expects one
// finding there, whose message matches the match's first group, read as a regular expression. A file the build would
// leave out counts like any other.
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
			at := filepath.ToSlash(rel) + ":" + strconv.Itoa(i+1)
			for _, m := range mark.FindAllStringSubmatch(line, -1) {
				pattern, err := regexp.Compile(m[1])
				if err != nil {
					return fmt.Errorf("%s: %w", at, err)
				}
				marks[at] = append(marks[at], pattern)
			}
		}
		return nil
	})
	return marks, err
}

// Compare returns how findings differ from the marks, line by line. At each line, findings are paired with the marks
// they match, as many pairs as can be made; then a finding left over is reported as not matching a mark left over,
// while one is left, and as unexpected once none is; and a mark left over, as one that no finding met. So each finding
// meets a mark of its own: a line with one mark and two findings fails, though both match it. A finding's Pos is
// file:line or file:line:column, the file as in the marks.
func (m Marks) Compare(findings []baselines.Finding) []string {
	lines := map[string][]int{} // the findings at each line, by their index in findings
	for i, finding := range findings {
		at := finding.Pos
		if strings.Count(at, ":") > 1 {
			at = at[:strings.LastIndex(at, ":")]
		}
		lines[at] = append(lines[at], i)
	}
	problems := make([]string, len(findings)) // each finding's problem, "" when it met a mark
	open := maps.Clone(m)                     // each line's marks that no finding met
	for at, indexes := range lines {
		met := matchMarks(findings, indexes, m[at])
		var left []*regexp.Regexp
		for j, pattern := range m[at] {
			if met[j] < 0 {
				left = append(left, pattern)
			}
		}
		for _, i := range indexes {
			finding := findings[i]
			switch {
			case slices.Contains(met, i):
			case len(left) > 0:
				problems[i] = fmt.Sprintf("%s: %q does not match `%s`", finding.Pos, finding.Message, left[0])
				left = left[1:]
			default:
				problems[i] = fmt.Sprintf("%s: unexpected finding: %s", finding.Pos, finding.Message)
			}
		}
		if len(left) > 0 {
			open[at] = left
		} else {
			delete(open, at)
		}
	}
	problems = slices.DeleteFunc(problems, func(problem string) bool { return problem == "" })
	for _, at := range slices.Sorted(maps.Keys(open)) {
		for _, pattern := range open[at] {
			problems = append(problems, fmt.Sprintf("%s: no finding matching `%s`", at, pattern))
		}
	}
	return problems
}

// matchMarks pairs the findings at a line, by their indexes, with the line's patterns that their messages match, as
// many pairs as can be made (a maximum bipartite matching, by augmenting paths): met[j] is the finding pattern j met,
// or -1. Two patterns that both match one message are paired so that neither is left unmet when another finding could
// meet one of them.
func matchMarks(findings []baselines.Finding, at []int, patterns []*regexp.Regexp) []int {
	met := slices.Repeat([]int{-1}, len(patterns))
	var augment func(i int, seen []bool) bool
	augment = func(i int, seen []bool) bool {
		for j, pattern := range patterns {
			if seen[j] || !pattern.MatchString(findings[i].Message) {
				continue
			}
			seen[j] = true
			if met[j] < 0 || augment(met[j], seen) {
				met[j] = i
				return true
			}
		}
		return false
	}
	for _, i := range at {
		augment(i, make([]bool, len(patterns)))
	}
	return met
}
