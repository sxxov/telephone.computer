package scope

import (
	"fmt"
	"path"
	"regexp"
	"strings"
)

// A Glob is a pattern of paths slash-separated from the repository's root, as golangci-lint's depguard takes a file's:
// *, ? and [...] match within one name (path.Match), and ** matches any number of names. What a Glob matches holds
// what is under it, so a folder's name matches every file there.
type Glob string

// Match reports whether file, slash-separated from the repository's root, is a path g matches or lies under one.
func (g Glob) Match(file string) bool {
	return matchGlobNames(strings.Split(string(g), "/"), strings.Split(file, "/"))
}

// matchGlobNames reports whether the names of a path start with names the pattern's match, one for one, and ** for any
// number of them.
func matchGlobNames(pattern, names []string) bool {
	switch {
	case len(pattern) == 0:
		return true
	case pattern[0] == "**":
		for i := range len(names) + 1 {
			if matchGlobNames(pattern[1:], names[i:]) {
				return true
			}
		}
		return false
	case len(names) == 0:
		return false
	}
	ok, _ := path.Match(pattern[0], names[0])
	return ok && matchGlobNames(pattern[1:], names[1:])
}

// check reports a name of g that path.Match cannot read, or a path that is not one from the root: absolute, with a
// trailing slash, or with an empty, . or .. name.
func (g Glob) check() error {
	if g == "" {
		return nil
	}
	for _, name := range strings.Split(string(g), "/") {
		if _, err := path.Match(name, ""); err != nil || name == "" || name == "." || name == ".." {
			return fmt.Errorf("glob %q: %q is no name of a path from the root", g, name)
		}
	}
	return nil
}

// ConvertToRegex returns g as a regex that finds it in an absolute path, as SwiftLint's included and excluded take one: from a
// slash, to a slash or the path's end.
func (g Glob) ConvertToRegex() string {
	var b strings.Builder
	b.WriteString("/")
	for i, name := range strings.Split(string(g), "/") {
		if i > 0 {
			b.WriteString("/")
		}
		if name == "**" {
			b.WriteString(".*")
			continue
		}
		for _, r := range name {
			switch r {
			case '*':
				b.WriteString("[^/]*")
			case '?':
				b.WriteString("[^/]")
			default:
				b.WriteString(regexp.QuoteMeta(string(r)))
			}
		}
	}
	b.WriteString("(?:/|$)")
	return b.String()
}
