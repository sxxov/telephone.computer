// Package baselines holds the findings a check tolerates today, and fails when they grow or go stale. A baseline only
// shrinks: the fix of a finding lowers its entry in the same commit, and an entry is added only by the commit that lands
// its rule, for what the codebase already breaks of it.
//
// An entry counts the findings of one rule in one top-level declaration of one file, so moving code inside a
// declaration keeps it, and a new finding next to an old one still fails. A file holds one entry per line:
//
//	<count> <rule> <file>#<declaration>
//
// with blank lines and lines starting with # skipped.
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

// Parse reads a baseline.
func Parse(r io.Reader) ([]Entry, error) {
	var entries []Entry
	seen := map[Key]bool{}
	scanner := bufio.NewScanner(r)
	for line := 1; scanner.Scan(); line++ {
		text := strings.TrimSpace(scanner.Text())
		if text == "" || strings.HasPrefix(text, "#") {
			continue
		}
		fields := strings.Fields(text)
		count, err := strconv.Atoi(fields[0])
		file, scope, found := "", "", false
		if len(fields) == 3 {
			file, scope, found = strings.Cut(fields[2], "#")
		}
		if err != nil || count < 1 || !found || file == "" {
			return nil, fmt.Errorf("line %d: want `<count> <rule> <file>#<declaration>`, got %q", line, text)
		}
		entry := Entry{Key: Key{Rule: fields[1], File: file, Scope: scope}, Count: count}
		if seen[entry.Key] {
			return nil, fmt.Errorf("line %d: %s is listed twice", line, entry.Key)
		}
		seen[entry.Key] = true
		entries = append(entries, entry)
	}
	return entries, scanner.Err()
}

// Format writes a baseline: the header as # comments, then the entries in order.
func Format(w io.Writer, header string, entries []Entry) error {
	var b strings.Builder
	for line := range strings.SplitSeq(strings.TrimSpace(header), "\n") {
		b.WriteString(strings.TrimSpace("# " + line))
		b.WriteByte('\n')
	}
	for _, entry := range Sorted(entries) {
		b.WriteString(entry.String())
		b.WriteByte('\n')
	}
	_, err := io.WriteString(w, b.String())
	return err
}

// Sorted returns entries ordered by file, declaration and rule.
func Sorted(entries []Entry) []Entry {
	return slices.SortedFunc(slices.Values(entries), func(a, b Entry) int { return compareKeys(a.Key, b.Key) })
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
	for _, entry := range Sorted(entries) {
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

// Grown returns the entries of next that prev does not hold or holds with a lower count: a branch whose baseline grew
// against its base fails.
func Grown(prev, next []Entry) []Entry {
	had := map[Key]int{}
	for _, entry := range prev {
		had[entry.Key] = entry.Count
	}
	var grown []Entry
	for _, entry := range Sorted(next) {
		if entry.Count > had[entry.Key] {
			grown = append(grown, entry)
		}
	}
	return grown
}

// Scope returns the name of the top-level declaration of file that holds pos, for Key.Scope.
func Scope(file *ast.File, pos token.Pos) string {
	for _, decl := range file.Decls {
		if pos < decl.Pos() || pos >= decl.End() {
			continue
		}
		switch decl := decl.(type) {
		case *ast.FuncDecl:
			if decl.Recv != nil && len(decl.Recv.List) > 0 {
				return receiver(decl.Recv.List[0].Type) + "." + decl.Name.Name
			}
			return decl.Name.Name
		case *ast.GenDecl:
			return firstName(decl)
		}
	}
	return ""
}

func receiver(expr ast.Expr) string {
	switch expr := expr.(type) {
	case *ast.StarExpr:
		return receiver(expr.X)
	case *ast.IndexExpr:
		return receiver(expr.X)
	case *ast.IndexListExpr:
		return receiver(expr.X)
	case *ast.Ident:
		return expr.Name
	}
	return ""
}

func firstName(decl *ast.GenDecl) string {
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
