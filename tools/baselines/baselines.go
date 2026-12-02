// Package baselines holds the findings a check tolerates today, and fails when they grow or go stale. A baseline only
// shrinks: the fix of a finding lowers its entry in the same commit, and no commit adds one. A rule lands with every
// finding it reports fixed, so it is never listed.
//
// An entry counts the findings of one rule in one top-level declaration of one file, so moving code inside a
// declaration keeps it, and a new finding next to an old one still fails. A baseline file reads:
//
//	# comments
//	rules: <the rules that hold old findings>
//	<count> <rule> <file>#<declaration>
//
// A rule the check runs that the rules line leaves out holds no old finding, so each of its findings fails.
package baselines

import (
	"bufio"
	"cmp"
	"fmt"
	"go/ast"
	"go/token"
	"io"
	"maps"
	"slices"
	"strconv"
	"strings"
)

// Key names what an entry counts: a rule's findings in one top-level declaration of one file.
type Key struct {
	Rule string
	// File is slash-separated, relative to the repository root.
	File string
	// Scope is the top-level declaration: a function, Type.Method, or the first name a var, const or type declares. It
	// is empty outside any declaration.
	Scope string
}

func (k Key) String() string { return k.Rule + " " + k.File + "#" + k.Scope }

// Entry is a tolerated count of findings.
type Entry struct {
	Key
	Count int
}

func (e Entry) String() string { return strconv.Itoa(e.Count) + " " + e.Key.String() }

// Finding is one finding of a check.
type Finding struct {
	Key
	// Pos is file:line:column, for people.
	Pos     string
	Message string
}

func (f Finding) String() string { return f.Pos + ": " + f.Message + " (" + f.Rule + ")" }

// MergeDuplicates returns findings in their order without repeats: a finding is one rule's message at one position,
// however many loads of its file report it, such as a package and its test variant, or two builds.
func MergeDuplicates(findings []Finding) []Finding {
	type id struct{ pos, rule, message string }
	seen := map[id]bool{}
	var unique []Finding
	for _, finding := range findings {
		if key := (id{finding.Pos, finding.Rule, finding.Message}); !seen[key] {
			seen[key] = true
			unique = append(unique, finding)
		}
	}
	return unique
}

// File is a baseline: the rules it covers and their tolerated findings.
type File struct {
	Rules   []string
	Entries []Entry
}

// Parse reads a baseline.
func Parse(r io.Reader) (File, error) {
	var file File
	seen := map[Key]bool{}
	scanner := bufio.NewScanner(r)
	for line := 1; scanner.Scan(); line++ {
		text := strings.TrimSpace(scanner.Text())
		if text == "" || strings.HasPrefix(text, "#") {
			continue
		}
		if rules, ok := strings.CutPrefix(text, "rules:"); ok {
			file.Rules = append(file.Rules, strings.Fields(rules)...)
			continue
		}
		entry, err := parseEntry(text)
		if err != nil {
			return File{}, fmt.Errorf("line %d: %w", line, err)
		}
		if seen[entry.Key] {
			return File{}, fmt.Errorf("line %d: %s is listed twice", line, entry.Key)
		}
		if !slices.Contains(file.Rules, entry.Rule) {
			return File{}, fmt.Errorf("line %d: rule %s is not on the rules line above it", line, entry.Rule)
		}
		seen[entry.Key] = true
		file.Entries = append(file.Entries, entry)
	}
	return file, scanner.Err()
}

func parseEntry(text string) (Entry, error) {
	fields := strings.Fields(text)
	count, err := strconv.Atoi(fields[0])
	path, scope, found := "", "", false
	if len(fields) == 3 {
		path, scope, found = strings.Cut(fields[2], "#")
	}
	if err != nil || count < 1 || !found || path == "" {
		return Entry{}, fmt.Errorf("want `<count> <rule> <file>#<declaration>`, got %q", text)
	}
	return Entry{Key: Key{Rule: fields[1], File: path, Scope: scope}, Count: count}, nil
}

// Format writes a baseline: the header as # comments, the rules line, then the entries in order.
func Format(w io.Writer, header string, file File) error {
	var b strings.Builder
	for line := range strings.SplitSeq(strings.TrimSpace(header), "\n") {
		b.WriteString(strings.TrimSpace("# " + line))
		b.WriteByte('\n')
	}
	b.WriteString("rules: " + strings.Join(slices.Sorted(slices.Values(file.Rules)), " ") + "\n")
	for _, entry := range SortEntries(file.Entries) {
		b.WriteString(entry.String())
		b.WriteByte('\n')
	}
	_, err := io.WriteString(w, b.String())
	return err
}

// SortEntries returns entries ordered by file, declaration and rule.
func SortEntries(entries []Entry) []Entry {
	return slices.SortedFunc(slices.Values(entries), func(a, b Entry) int { return compareKeys(a.Key, b.Key) })
}

// CheckRules returns what is wrong with the rules line for a check that runs ran: a rule the line lists that it does
// not run.
func (f File) CheckRules(ran []string) []string {
	var problems []string
	for _, rule := range f.Rules {
		if !slices.Contains(ran, rule) {
			problems = append(problems, "rule "+rule+" is on the rules line but does not run: remove it")
		}
	}
	return problems
}

// Compare returns the findings of every key found more often than its entry allows (all of that key's findings, since
// which of them is new cannot be told), and every entry found less often than it says, with the count found.
func Compare(entries []Entry, findings []Finding) (over []Finding, stale []Entry) {
	allowed := map[Key]int{}
	for _, entry := range entries {
		allowed[entry.Key] = entry.Count
	}
	found := map[Key][]Finding{}
	for _, finding := range findings {
		found[finding.Key] = append(found[finding.Key], finding)
	}
	for _, key := range slices.SortedFunc(maps.Keys(found), compareKeys) {
		if len(found[key]) > allowed[key] {
			over = append(over, found[key]...)
		}
	}
	for _, entry := range SortEntries(entries) {
		if n := len(found[entry.Key]); n < entry.Count {
			stale = append(stale, Entry{Key: entry.Key, Count: n})
		}
	}
	return over, stale
}

// Shrink returns the entries lowered to what is found, without the ones found no more. It never raises an entry or
// adds one.
func Shrink(entries []Entry, findings []Finding) []Entry {
	found := map[Key]int{}
	for _, finding := range findings {
		found[finding.Key]++
	}
	var shrunk []Entry
	for _, entry := range entries {
		if n := min(entry.Count, found[entry.Key]); n > 0 {
			shrunk = append(shrunk, Entry{Key: entry.Key, Count: n})
		}
	}
	return shrunk
}

// FindGrown returns the entries of next that grew against prev: new or higher, whatever the rules line says, since no
// rule lands with a list of what it finds.
func FindGrown(prev, next File) []Entry {
	had := map[Key]int{}
	for _, entry := range prev.Entries {
		had[entry.Key] = entry.Count
	}
	var grown []Entry
	for _, entry := range SortEntries(next.Entries) {
		if entry.Count > had[entry.Key] {
			grown = append(grown, entry)
		}
	}
	return grown
}

// FindScope returns the name of the top-level declaration of file that holds pos, for Key.FindScope.
func FindScope(file *ast.File, pos token.Pos) string {
	for _, decl := range file.Decls {
		if pos < decl.Pos() || pos >= decl.End() {
			continue
		}
		switch decl := decl.(type) {
		case *ast.FuncDecl:
			if decl.Recv != nil && len(decl.Recv.List) > 0 {
				return formatReceiver(decl.Recv.List[0].Type) + "." + decl.Name.Name
			}
			return decl.Name.Name
		case *ast.GenDecl:
			return findFirstName(decl)
		}
	}
	return ""
}

func formatReceiver(expr ast.Expr) string {
	switch expr := expr.(type) {
	case *ast.StarExpr:
		return formatReceiver(expr.X)
	case *ast.IndexExpr:
		return formatReceiver(expr.X)
	case *ast.IndexListExpr:
		return formatReceiver(expr.X)
	case *ast.Ident:
		return expr.Name
	}
	return ""
}

func findFirstName(decl *ast.GenDecl) string {
	for _, spec := range decl.Specs {
		switch spec := spec.(type) {
		case *ast.ValueSpec:
			return spec.Names[0].Name
		case *ast.TypeSpec:
			return spec.Name.Name
		case *ast.ImportSpec:
			return "import"
		}
	}
	return ""
}

func compareKeys(a, b Key) int {
	return cmp.Or(cmp.Compare(a.File, b.File), cmp.Compare(a.Scope, b.Scope), cmp.Compare(a.Rule, b.Rule))
}
