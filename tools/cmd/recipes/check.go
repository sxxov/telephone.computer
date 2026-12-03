package main

import (
	"errors"
	"fmt"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"sort"
	"strings"

	"telephone.computer/tools/internal/frontmatter"
	"telephone.computer/tools/internal/mise"
)

// requiredSections are the headings every recipe has. Its frontmatter description says when to use it.
var requiredSections = []string{"## Steps", "## Reference", "## Done when"}

// everyTool lists the roles that keep every tool, so need no tools line: the delivery lead, the principal session,
// which starts and continues the others.
var everyTool = []string{"delivery-lead"}

var ticketPattern = regexp.MustCompile(`\bV[0-9]+-[0-9]+\b`)

type problem struct {
	file string
	line int
	msg  string
}

func (p problem) String() string {
	if p.line == 0 {
		return p.file + ": " + p.msg
	}
	return fmt.Sprintf("%s:%d: %s", p.file, p.line, p.msg)
}

// checker holds what every file's names resolve against: the repository, its mise tasks, agents.md's pending names
// (any file may name them before they exist), and the roles' territory (what each role file lists under "You own",
// which role files may name before it is built).
type checker struct {
	fsys     fs.FS
	tasks    map[string]mise.Task
	pending  map[string]name
	owned    map[string]bool
	unbuilt  map[string]bool // owned names that do not exist yet
	problems []problem
	resolved int
}

func (c *checker) reportProblem(file string, line int, format string, args ...any) {
	c.problems = append(c.problems, problem{file, line, fmt.Sprintf(format, args...)})
}

// newChecker reads agents.md, and reports its line cap and any pending item without its ticket. tasks are the
// repository's, as mise reads them.
func newChecker(fsys fs.FS, tasks map[string]mise.Task) (*checker, error) {
	c := &checker{fsys: fsys, tasks: tasks, pending: map[string]name{}, owned: map[string]bool{}, unbuilt: map[string]bool{}}
	src, err := fs.ReadFile(fsys, agentsFile)
	if err != nil {
		return nil, err
	}
	text := string(src)
	for _, b := range parseBullets(text, notBuilt) {
		before := b.text
		if i := strings.Index(strings.ToLower(before), "meanwhile"); i >= 0 {
			before = before[:i]
		}
		names := extractNames(before, ".")
		if len(names) > 0 && !ticketPattern.MatchString(before) {
			c.reportProblem(agentsFile, b.line, "a %q item names %s without the ticket that creates it", notBuilt, names[0])
		}
		for _, n := range names {
			n.line = b.line
			c.pending[n.formatKey()] = n
		}
	}
	return c, nil
}

// reportLanded reports pending names that exist now, so their line in agents.md goes when the ticket lands.
func (c *checker) reportLanded() {
	keys := make([]string, 0, len(c.pending))
	for k := range c.pending {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		n := c.pending[k]
		if resolveName(c.fsys, n, c.tasks) == nil {
			c.reportProblem(agentsFile, n.line, "%s exists now: delete it from %q", n, notBuilt)
		}
	}
}

// checkNames checks that every name in file exists or is pending. In a role file, a name some role owns may be unbuilt.
func (c *checker) checkNames(file, text string) {
	role := strings.HasPrefix(file, rolesDir+"/")
	for _, n := range extractNames(text, path.Dir(file)) {
		if _, ok := c.pending[n.formatKey()]; ok {
			continue
		}
		if role && c.owned[n.formatKey()] && resolveName(c.fsys, n, c.tasks) != nil {
			c.unbuilt[n.String()] = true
			continue
		}
		if err := resolveName(c.fsys, n, c.tasks); err != nil {
			c.reportProblem(file, n.line, "%s %v", n, err)
			continue
		}
		c.resolved++
	}
}

// checkRecipe checks one recipe's format and names. dir is its folder under .claude/skills.
func (c *checker) checkRecipe(dir string) error {
	file := path.Join(skillsDir, dir, "SKILL.md")
	src, err := fs.ReadFile(c.fsys, file)
	if errors.Is(err, fs.ErrNotExist) {
		c.reportProblem(path.Join(skillsDir, dir), 0, "has no SKILL.md")
		return nil
	}
	if err != nil {
		return err
	}
	text := string(src)
	front, _, ok := frontmatter.Parse(text)
	switch {
	case !ok:
		c.reportProblem(file, 1, "does not start with --- frontmatter (name, description)")
	case front["name"] != dir:
		c.reportProblem(file, 1, "frontmatter name %q is not its folder %q", front["name"], dir)
	case front["description"] == "":
		c.reportProblem(file, 1, "has no frontmatter description: say when to use the recipe")
	}
	for _, s := range requiredSections {
		if strings.TrimSpace(findSection(text, s)) == "" {
			c.reportProblem(file, 0, "has no %q section, or it is empty", s)
		}
	}
	if !hasPath(findSection(text, "## Reference")) {
		c.reportProblem(file, 0, "names no reference module path or symbol under %q", "## Reference")
	}
	c.checkNames(file, text)
	return nil
}

// checkRole checks a role file's frontmatter lists its tools: a role without a tools line loads every tool, and each
// tool's schema rides on every call it makes. The roles in everyTool are exempt.
func (c *checker) checkRole(file, text string) {
	front, _, ok := frontmatter.Parse(text)
	switch {
	case !ok:
		c.reportProblem(file, 1, "does not start with --- frontmatter (name, description, tools)")
	case slices.Contains(everyTool, strings.TrimSuffix(path.Base(file), ".md")):
	case front["tools"] == "":
		c.reportProblem(file, 1, "has no tools: line: list the tools the role uses, or it loads every tool")
	}
}

// checkRepository runs every check on the repository in fsys, whose tasks are tasks: agents.md and the role files, then
// each recipe.
func checkRepository(fsys fs.FS, tasks map[string]mise.Task) (*checker, error) {
	c, err := newChecker(fsys, tasks)
	if err != nil {
		return nil, err
	}
	c.reportLanded()
	roles, err := fs.Glob(fsys, rolesDir+"/*.md")
	if err != nil {
		return nil, err
	}
	files := append([]string{agentsFile}, roles...)
	texts := make(map[string]string, len(files))
	for _, file := range files {
		src, err := fs.ReadFile(fsys, file)
		if err != nil {
			return nil, err
		}
		texts[file] = string(src)
	}
	for _, file := range roles {
		c.checkRole(file, texts[file])
		for _, n := range extractNames(findSection(texts[file], "## You own"), path.Dir(file)) {
			c.owned[n.formatKey()] = true
		}
	}
	for _, file := range files {
		c.checkNames(file, texts[file])
	}
	entries, err := fs.ReadDir(fsys, skillsDir)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	for _, e := range entries {
		if !e.IsDir() {
			c.reportProblem(path.Join(skillsDir, e.Name()), 0, "is not a recipe folder")
			continue
		}
		if err := c.checkRecipe(e.Name()); err != nil {
			return nil, err
		}
	}
	return c, nil
}

type bullet struct {
	text string
	line int
}

// parseBullets returns the list items under heading, each with its continuation lines joined.
func parseBullets(text, heading string) []bullet {
	var out []bullet
	in := false
	for i, l := range strings.Split(text, "\n") {
		switch {
		case strings.HasPrefix(l, "## "):
			in = strings.TrimSpace(l) == heading
		case !in:
		case strings.HasPrefix(l, "- "):
			out = append(out, bullet{l, i + 1})
		case strings.HasPrefix(l, "  ") && len(out) > 0:
			out[len(out)-1].text += " " + strings.TrimSpace(l)
		}
	}
	return out
}

// findSection returns the text under heading, up to the next heading of the same level.
func findSection(text, heading string) string {
	var b strings.Builder
	in := false
	for _, l := range strings.Split(text, "\n") {
		if strings.HasPrefix(l, "## ") {
			in = strings.TrimSpace(l) == heading
			continue
		}
		if in {
			b.WriteString(l + "\n")
		}
	}
	return b.String()
}

func hasPath(text string) bool {
	for _, n := range extractNames(text, ".") {
		if n.kind == pathName || n.kind == symbolName {
			return true
		}
	}
	return false
}
