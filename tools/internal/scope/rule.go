package scope

import (
	"bytes"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

// A Rule is what LintName says of one rule: the paths it reports in (every path when there are none), the exceptions
// it spares, its own settings, which the rule decodes (ReadSettings), and the names the owner keeps.
type Rule struct {
	Paths    []Glob      `yaml:"paths"`
	Exclude  []Exclusion `yaml:"exclude"`
	Settings yaml.Node   `yaml:"settings"`
	Keep     []Kept      `yaml:"keep"`
}

// check reports what is wrong with r: a glob that does not compile, an exclude entry Exclusion.check refuses, and a
// kept name without its file or why. swift says whether r is a Swift rule, which alone reads a source.
func (r Rule) check(swift bool) error {
	var errs []error
	for _, g := range r.Paths {
		errs = append(errs, g.check())
	}
	for i, x := range r.Exclude {
		if err := x.check(swift); err != nil {
			errs = append(errs, fmt.Errorf("exclude[%d]: %w", i, err))
		}
	}
	for _, k := range r.Keep {
		if k.Name == "" || k.Path == "" || k.Why == "" {
			errs = append(errs, fmt.Errorf("keep %q in %q: give a name, a path and a why", k.Name, k.Path))
		}
	}
	return errors.Join(errs...)
}

// Reaches reports whether r reports in file, a path from the repository's root: one of its Paths matches, or it has
// none.
func (r Rule) Reaches(file string) bool {
	return len(r.Paths) == 0 || slices.ContainsFunc(r.Paths, func(g Glob) bool { return g.Match(file) })
}

// Spares reports whether an exclude entry of r spares a finding in file whose message is message (Exclusion.Spares).
func (r Rule) Spares(file, message string) bool {
	return slices.ContainsFunc(r.Exclude, func(x Exclusion) bool { return x.Spares(file, message) })
}

// Keeps reports whether the owner keeps name in file, which ends in the kept path: an analyzer sees a file by its
// absolute path, and LintName names it from the repository's root.
func (r Rule) Keeps(name, file string) bool {
	file = filepath.ToSlash(file)
	return slices.ContainsFunc(r.Keep, func(k Kept) bool {
		return k.Name == name && (file == k.Path || strings.HasSuffix(file, "/"+k.Path))
	})
}

// DecodeSettings decodes r's settings into v, strictly: a setting v has no field for fails.
func (r Rule) DecodeSettings(v any) error {
	if r.Settings.IsZero() {
		return nil
	}
	data, err := yaml.Marshal(&r.Settings)
	if err != nil {
		return err
	}
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	return decoder.Decode(v)
}
