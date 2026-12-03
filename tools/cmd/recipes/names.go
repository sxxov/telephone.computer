package main

import (
	"path"
	"regexp"
	"strconv"
	"strings"
)

// kind is what a name refers to, and so how it is resolved.
type kind int

const (
	pathName   kind = iota // a file, folder or glob, from the repository root (a link: from the file's folder)
	symbolName             // `path#Symbol`: a declaration in that file, or in that Go package
	taskName               // `mise run <task>`: a task in mise.toml
	recipeName             // the `<name>` recipe: .claude/skills/<name>/SKILL.md
)

// name is one checkable reference in a Markdown file.
type name struct {
	kind   kind
	target string // the path or glob, the task, or the recipe
	symbol string // symbolName only
	line   int
}

// formatKey identifies what a name refers to, wherever it is written.
func (n name) formatKey() string {
	return strconv.Itoa(int(n.kind)) + ":" + n.target + "#" + n.symbol
}

func (n name) String() string {
	switch n.kind {
	case symbolName:
		return n.target + "#" + n.symbol
	case taskName:
		return "mise run " + n.target
	case recipeName:
		return "the " + n.target + " recipe"
	case pathName:
	}
	return n.target
}

var (
	codeSpan   = regexp.MustCompile("`([^`]+)`")
	linkTarget = regexp.MustCompile(`\]\(([^)\s]+)\)`)
	recipeWord = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
	fileExt    = regexp.MustCompile(`\.(md|go|mod|work|toml|json|ya?ml|sql|proto|swift|kts?|tsx?|sh)$`)
)

// extractNames returns the names in Markdown text from a file in folder dir. Names are code spans and link targets.
// Prose, fenced blocks, templates (anything with <...>), commands with spaces other than `mise run`, and paths
// outside the repository (~/..., /...) are not names.
func extractNames(text, dir string) []name {
	var names []name
	fenced := false
	for i, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "```") {
			fenced = !fenced
			continue
		}
		if fenced {
			continue
		}
		for _, m := range codeSpan.FindAllStringSubmatchIndex(line, -1) {
			if n, ok := classify(line[m[2]:m[3]], line[m[1]:]); ok {
				n.line = i + 1
				names = append(names, n)
			}
		}
		for _, m := range linkTarget.FindAllStringSubmatch(line, -1) {
			if n, ok := readLinkTarget(m[1], dir); ok {
				n.line = i + 1
				names = append(names, n)
			}
		}
	}
	return names
}

// classify reads one code span, given the text that follows it.
func classify(span, after string) (name, bool) {
	if task, ok := strings.CutPrefix(span, "mise run "); ok {
		fields := strings.Fields(task)
		if len(fields) == 0 {
			return name{}, false
		}
		return name{kind: taskName, target: fields[0]}, true
	}
	if strings.ContainsAny(span, " <>") || strings.ContainsAny(span[:1], "~/@") || strings.Contains(span, "://") {
		return name{}, false
	}
	if strings.HasPrefix(after, " recipe") && recipeWord.MatchString(span) {
		return name{kind: recipeName, target: span}, true
	}
	p, symbol, hasSymbol := strings.Cut(span, "#")
	if !strings.Contains(p, "/") && !fileExt.MatchString(p) {
		return name{}, false
	}
	if hasSymbol && symbol != "" && !strings.HasSuffix(p, ".md") {
		return name{kind: symbolName, target: path.Clean(p), symbol: symbol}, true
	}
	return name{kind: pathName, target: path.Clean(p)}, true
}

// readLinkTarget reads one link target. Anchors are not checked: a Markdown heading is prose.
func readLinkTarget(target, dir string) (name, bool) {
	if strings.Contains(target, "://") || strings.HasPrefix(target, "mailto:") || strings.HasPrefix(target, "#") {
		return name{}, false
	}
	p, _, _ := strings.Cut(target, "#")
	return name{kind: pathName, target: path.Join(dir, p)}, true
}
