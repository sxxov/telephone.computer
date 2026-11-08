package main

import (
	"fmt"
	"os"
	"strings"
	"testing"
	"testing/fstest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

const agentsOK = `# Repo

## Not built yet
- 'gen/' and 'mise run gen' (V9-01); the 'add-test' recipe (V9-02): meanwhile 'lib/thing.go'.

## Every change
Run 'mise run check', see 'lib/thing.go#Thing', and generate into 'gen/'.
`

const recipeOK = `---
name: add-thing
description: Use when adding a thing.
---

## Steps
1. Copy 'lib/thing.go#Thing', then follow the 'add-test' recipe.

## Reference
- 'lib/thing.go'

## Done when
- 'mise run check' passes.
`

// repo returns a passing repository, with files replaced or added by edits (path, then contents; "" deletes).
func repo(edits ...string) fstest.MapFS {
	fsys := fstest.MapFS{
		"lib/thing.go":                      {Data: []byte("package lib\n\ntype Thing struct{}\n")},
		agentsFile:                          {Data: []byte(tick(agentsOK))},
		".claude/skills/add-thing/SKILL.md": {Data: []byte(tick(recipeOK))},
	}
	for i := 0; i+1 < len(edits); i += 2 {
		if edits[i+1] == "" {
			delete(fsys, edits[i])
			continue
		}
		fsys[edits[i]] = &fstest.MapFile{Data: []byte(tick(edits[i+1]))}
	}
	return fsys
}

func problems(t *testing.T, fsys fstest.MapFS) []string {
	t.Helper()
	c, err := check(fsys, map[string]mise.Task{"check": {}})
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, p := range c.problems {
		out = append(out, p.String())
	}
	return out
}

func TestCheckPassesWithPendingNamesAndRecipes(t *testing.T) {
	if got := problems(t, repo()); len(got) != 0 {
		t.Errorf("problems on a clean repository: %v", got)
	}
}

// roleFront is a role file's frontmatter, five lines with its tools line.
const roleFront = "---\nname: role\ndescription: Use for things.\ntools: Bash, Read\n---\n"

const roleOwner = roleFront + `# Owner

## You own
- 'core/thing/' and 'mise run audit'.

## How you work
- Keep 'core/thing/' small; read 'lib/thing.go'.
`

func TestRoleFilesMayNameUnbuiltTerritory(t *testing.T) {
	other := roleFront + "# Other\n\n## How you work\n- Ask about 'core/thing/' and run 'mise run audit'.\n"
	got := problems(t, repo(".claude/agents/owner.md", roleOwner, ".claude/agents/other.md", other))
	if len(got) != 0 {
		t.Errorf("unbuilt territory named by role files: %v", got)
	}
	cases := []struct {
		why   string
		fsys  fstest.MapFS
		wants string
	}{
		{"a role file names something nobody owns", repo(".claude/agents/owner.md", roleOwner, ".claude/agents/other.md",
			roleFront+"## How you work\n- See 'core/other/'.\n"), ".claude/agents/other.md:7: core/other does not exist"},
		{"agents.md names territory that is not pending", repo(".claude/agents/owner.md", roleOwner,
			agentsFile, agentsOK+"Also 'core/thing/'.\n"), "agents.md:8: core/thing does not exist"},
		{"a role file names a missing path outside territory", repo(".claude/agents/owner.md",
			strings.Replace(roleOwner, "read 'lib/thing.go'", "read 'lib/gone.go'", 1)), "owner.md:12: lib/gone.go does not exist"},
	}
	for _, c := range cases {
		if got := problems(t, c.fsys); !strings.Contains(fmt.Sprint(got), c.wants) {
			t.Errorf("%s: got %v, want a problem containing %q", c.why, got, c.wants)
		}
	}
}

func TestCheckFails(t *testing.T) {
	recipe := ".claude/skills/add-thing/SKILL.md"
	cases := []struct {
		why   string
		fsys  fstest.MapFS
		wants string
	}{
		{"a pending item has landed", repo("gen/a.go", "package gen\n"), `agents.md:4: gen exists now`},
		{"a pending recipe has landed", repo(".claude/skills/add-test/SKILL.md", "x"), "the add-test recipe exists now"},
		{"a pending item has no ticket", repo(agentsFile, "## Not built yet\n- 'gen/' soon.\n"), "without the ticket"},
		{"a fallback after meanwhile is missing", repo("lib/thing.go", ""), "agents.md:4: lib/thing.go does not exist"},
		{"a recipe names a missing symbol", repo("lib/thing.go", "package lib\n\ntype Other struct{}\n"),
			recipe + ":7: lib/thing.go#Thing does not declare Thing"},
		{"a recipe names a missing task", repo(recipe, strings.Replace(recipeOK, "mise run check", "mise run lint", 1)),
			"mise run lint is not a task"},
		{"no frontmatter", repo(recipe, recipeOK[strings.Index(recipeOK, "## Steps"):]), "frontmatter"},
		{"the frontmatter name is not the folder", repo(recipe, strings.Replace(recipeOK, "add-thing", "x", 1)),
			`name "x" is not its folder "add-thing"`},
		{"no description", repo(recipe, strings.Replace(recipeOK, "Use when adding a thing.", "", 1)), "no frontmatter description"},
		{"a section is missing", repo(recipe, strings.Replace(recipeOK, "## Done when", "## Done", 1)), `no "## Done when"`},
		{"the reference names no path", repo(recipe, strings.Replace(recipeOK, "- 'lib/thing.go'", "- the thing", 1)),
			"names no reference module"},
		{"a recipe is over 60 lines", repo(recipe, recipeOK+strings.Repeat("\n", 60)), "a recipe has at most 60"},
		{"agents.md is over 60 lines", repo(agentsFile, agentsOK+strings.Repeat("\n", 60)), "the cap is 60"},
		{"a recipe folder has no SKILL.md", repo(".claude/skills/empty/notes.txt", "x"), ".claude/skills/empty: has no SKILL.md"},
		{"a stray file in the skills folder", repo(".claude/skills/README.md", "x"), "is not a recipe folder"},
	}
	for _, c := range cases {
		got := problems(t, c.fsys)
		if !strings.Contains(fmt.Sprint(got), c.wants) {
			t.Errorf("%s: got %v, want a problem containing %q", c.why, got, c.wants)
		}
	}
}

// A role file lists its tools, or it loads every tool; only the roles in everyTool keep every tool.
func TestRoleFilesListTheirTools(t *testing.T) {
	file := ".claude/agents/owner.md"
	noTools := strings.Replace(roleOwner, "tools: Bash, Read\n", "", 1)
	cases := []struct {
		why, text, wants string
	}{
		{"no tools line", noTools, file + ":1: has no tools: line"},
		{"an empty tools line", strings.Replace(roleOwner, "tools: Bash, Read", "tools:", 1), file + ":1: has no tools: line"},
		{"no frontmatter", roleOwner[len(roleFront):], file + ":1: does not start with --- frontmatter"},
	}
	for _, c := range cases {
		if got := problems(t, repo(file, c.text)); !strings.Contains(fmt.Sprint(got), c.wants) {
			t.Errorf("%s: got %v, want a problem containing %q", c.why, got, c.wants)
		}
	}
	for _, role := range everyTool {
		if got := problems(t, repo(".claude/agents/"+role+".md", noTools)); len(got) != 0 {
			t.Errorf("%s keeps every tool, yet: %v", role, got)
		}
	}
}

// everyTool names role files that exist, so the exemption goes with its role. It stats each through fixture.Outside.
func TestEveryToolRolesExist(t *testing.T) {
	for _, role := range everyTool {
		if _, err := os.Stat(fixture.Outside(t, rolesDir+"/"+role+".md")); err != nil {
			t.Errorf("everyTool names %s: %v", role, err)
		}
	}
}
