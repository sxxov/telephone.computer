package scope

import (
	"bytes"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

// LintName is the name of the file at the repository's root that says where each of our rules applies, what it
// spares and the names the owner keeps (proposal 0032).
const LintName = "lint.yml"

// Lint is LintName as read from the repository the process runs in, and lintRoot that repository's root: the nearest
// folder at or above the working folder that holds one. Every tool that imports scope reads it once, as it starts,
// and stops on a file it cannot read: a rule that read nothing would pass everything by.
var Lint, lintRoot = readLint()

// A LintFile is what LintName says: the places the rules share, by name, and each runner's rules by name.
type LintFile struct {
	Version       string              `yaml:"version"`
	Places        map[string][]string `yaml:"places"`
	Analyzers     map[string]Rule     `yaml:"analyzers"`
	Layout        map[string]Rule     `yaml:"layout"`
	Audit         map[string]Rule     `yaml:"audit"`
	Swiftlint     map[string]Rule     `yaml:"swiftlint"`
	Accessibility map[string]Rule     `yaml:"accessibility"`
}

// lintVersion is the version of LintName's shape this reader reads.
const lintVersion = "1"

// readLint reads LintName from the nearest folder at or above the working folder that holds one, and returns it and
// that folder. It panics with what is wrong when it cannot.
func readLint() (LintFile, string) {
	lint, root, err := findLint()
	if err != nil {
		panic(err)
	}
	return lint, root
}

// findLint reads LintName from the nearest folder at or above the working folder that holds one, and returns it and
// that folder.
func findLint() (LintFile, string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return LintFile{}, "", err
	}
	for {
		data, err := os.ReadFile(filepath.Join(dir, LintName))
		if err == nil {
			lint, err := ParseLint(data)
			if err != nil {
				return LintFile{}, "", fmt.Errorf("%s: %w", filepath.Join(dir, LintName), err)
			}
			return lint, dir, nil
		}
		if !errors.Is(err, os.ErrNotExist) {
			return LintFile{}, "", err
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return LintFile{}, "", fmt.Errorf("no %s at or above the working folder", LintName)
		}
		dir = parent
	}
}

// ParseLint reads data as LintName, strictly: it refuses a key it does not know, a version other than its own, and a
// rule Rule.check refuses.
func ParseLint(data []byte) (LintFile, error) {
	var lint LintFile
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	if err := decoder.Decode(&lint); err != nil {
		return LintFile{}, err
	}
	if lint.Version != lintVersion {
		return LintFile{}, fmt.Errorf("version %q; this reader reads version %q", lint.Version, lintVersion)
	}
	var errs []error
	for section, rules := range lint.listSections() {
		for name, rule := range rules {
			if err := rule.check(section == "swiftlint"); err != nil {
				errs = append(errs, fmt.Errorf("%s.%s: %w", section, name, err))
			}
		}
	}
	return lint, errors.Join(errs...)
}

// listSections returns each runner's rules by the section's name in LintName.
func (l LintFile) listSections() map[string]map[string]Rule {
	return map[string]map[string]Rule{
		"analyzers": l.Analyzers, "layout": l.Layout, "audit": l.Audit, "swiftlint": l.Swiftlint,
		"accessibility": l.Accessibility,
	}
}

// CheckTree reports each path l names that names nothing in files, the repository's files slash-separated from its
// root: a place's folder, file or function's package, a rule's glob, and a kept name's file (less any #part, as the
// accessibility audit names a page's view in its file).
func (l LintFile) CheckTree(files []string) error {
	files = slices.Sorted(slices.Values(files))
	exists := func(p string) bool {
		_, found := slices.BinarySearch(files, p)
		return found || slices.ContainsFunc(files, func(f string) bool { return strings.HasPrefix(f, p+"/") })
	}
	var errs []error
	for _, name := range slices.Sorted(maps.Keys(l.Places)) {
		for _, entry := range l.Places[name] {
			if !exists(entry) && (findPlacePackage(entry) == "" || !exists(findPlacePackage(entry))) {
				errs = append(errs, fmt.Errorf("places.%s: %s names nothing in the tree", name, entry))
			}
		}
	}
	for section, rules := range l.listSections() {
		for name, rule := range rules {
			globs := slices.Clone(rule.Paths)
			for _, x := range rule.Exclude {
				globs = append(append(globs, x.Path), x.PathExcept...)
			}
			for _, g := range globs {
				if g != "" && !slices.ContainsFunc(files, g.Match) {
					errs = append(errs, fmt.Errorf("%s.%s: %s matches nothing in the tree", section, name, g))
				}
			}
			for _, k := range rule.Keep {
				if file, _, _ := strings.Cut(k.Path, "#"); !exists(file) {
					errs = append(errs, fmt.Errorf("%s.%s: keeps %s in %s, which is not in the tree", section, name,
						k.Name, k.Path))
				}
			}
		}
	}
	return errors.Join(errs...)
}

// CheckRules reports each rule of l's section that is not one of known, the rules its runner runs.
func (l LintFile) CheckRules(section string, known []string) error {
	var errs []error
	for name := range l.listSections()[section] {
		if !slices.Contains(known, name) {
			errs = append(errs, fmt.Errorf("%s: %s.%s is no rule %s runs", LintName, section, name, section))
		}
	}
	return errors.Join(errs...)
}
