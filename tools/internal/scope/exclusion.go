package scope

import (
	"errors"
	"regexp"
)

// An Exclusion spares a rule's findings that match all it gives: a file Path matches and PathExcept does not, and
// whose message Text matches; or, for a Swift rule, a match whose Source does, which tools/codegen/swiftlint writes
// into the rule's regex. Why says why.
type Exclusion struct {
	Path       Glob   `yaml:"path"`
	PathExcept Glob   `yaml:"path-except"`
	Text       string `yaml:"text"`
	Source     string `yaml:"source"`
	Why        string `yaml:"why"`
}

// check reports what is wrong with x: no why, nothing to match, so it spares everything, a source in a rule that
// reads none (swift says whether it does), and a glob or regex that does not compile.
func (x Exclusion) check(swift bool) error {
	var err error
	switch {
	case x.Why == "":
		err = errors.New("has no why")
	case x.Path == "" && x.PathExcept == "" && x.Text == "" && x.Source == "":
		err = errors.New("spares everything: give a path, path-except, text or source")
	case x.Source != "" && !swift:
		err = errors.New("has a source, which only a Swift rule reads")
	}
	errs := []error{err, x.Path.check(), x.PathExcept.check()}
	for _, expr := range []string{x.Text, x.Source} {
		if expr != "" {
			_, err := regexp.Compile(expr)
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// Spares reports whether x spares a finding in file, a path from the repository's root, whose message is message. A
// source entry spares nothing here: it is the Swift rule's regex's to spare.
func (x Exclusion) Spares(file, message string) bool {
	return x.Source == "" && (x.Path == "" || x.Path.Match(file)) &&
		(x.PathExcept == "" || !x.PathExcept.Match(file)) &&
		(x.Text == "" || regexp.MustCompile(x.Text).MatchString(message))
}
