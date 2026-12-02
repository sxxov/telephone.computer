package scope

import (
	"errors"
	"regexp"
	"slices"

	"gopkg.in/yaml.v3"
)

// An Exclusion spares a rule's findings that match all it gives: a file Path matches and no glob of PathExcept does,
// and whose message Text matches; or, for a Swift rule, a match whose Source does, which tools/lint/swiftlint writes
// into the rule's regex. Why says why.
type Exclusion struct {
	Path       Glob          `yaml:"path"`
	PathExcept []Glob        `yaml:"path-except"`
	Text       ExclusionText `yaml:"text"`
	Source     string        `yaml:"source"`
	Why        string        `yaml:"why"`
}

// check reports what is wrong with x: no why, nothing to match, so it spares everything, a source in a rule that
// reads none (swift says whether it does), and a glob or regex that does not compile.
func (x Exclusion) check(swift bool) error {
	var err error
	switch {
	case x.Why == "":
		err = errors.New("has no why")
	case x.Path == "" && len(x.PathExcept) == 0 && x.Text.Regexp == nil && x.Source == "":
		err = errors.New("spares everything: give a path, path-except, text or source")
	case x.Source != "" && !swift:
		err = errors.New("has a source, which only a Swift rule reads")
	}
	errs := []error{err, x.Path.check()}
	for _, g := range x.PathExcept {
		errs = append(errs, g.check())
	}
	if x.Source != "" {
		_, err := regexp.Compile(x.Source)
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}

// Spares reports whether x spares a finding in file, a path from the repository's root, whose message is message. A
// source entry spares nothing here: it is the Swift rule's regex's to spare.
func (x Exclusion) Spares(file, message string) bool {
	return x.Source == "" && (x.Path == "" || x.Path.Match(file)) &&
		!slices.ContainsFunc(x.PathExcept, func(g Glob) bool { return g.Match(file) }) &&
		(x.Text.Regexp == nil || x.Text.MatchString(message))
}

// An ExclusionText is an exclude entry's regex of a finding's message, compiled once, as LintName is read, rather
// than at every finding it is asked of.
type ExclusionText struct{ *regexp.Regexp }

// UnmarshalYAML compiles the regex node holds, and fails on one that does not compile.
func (t *ExclusionText) UnmarshalYAML(node *yaml.Node) error {
	var expr string
	if err := node.Decode(&expr); err != nil {
		return err
	}
	if expr == "" {
		return errors.New("an empty text matches every message: give a regex, or no text")
	}
	re, err := regexp.Compile(expr)
	t.Regexp = re
	return err
}
