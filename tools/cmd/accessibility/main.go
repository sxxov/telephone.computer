// Command accessibility holds the iOS accessibility audit's findings to tools/baselines/iosaudit.txt. The audit
// (ios/Packages/DesignSystem/Catalogue/Audit) writes one report a page and variant into a folder, as test:ios-l3 has
// it do; each finding counts under its audit type, in the file and declaration of the view its page shows
// (tools/catalogue's Pages). It fails on a finding the baseline does not hold, on an entry found less often than it
// says, and on a run that left a page out or audited one in other variants than the rest. Contrast, Dynamic Type and
// clipped text are not judged yet: it prints how they moved from their entries, which stay exact, until two runs from
// a fresh Simulator agree on their counts (the lead's ruling on V2-24, 2026-11-21).
//
//	accessibility [-dry-run] [-verbose] [-shrink [-yes]] [-diff [-base main]] [-findings folder]
//
// -diff prints how each rule moved since the merge base with -base, and judges nothing. -shrink lowers stale entries
// and writes only with -yes; nothing adds an entry but the commit that lands its rule.
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/catalogue"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/scope"
)

// folder is where test:ios-l3 has the audit write its reports, from the repository's root.
var folder = flag.String("findings", ".build/ios-catalogue/audit", "the folder of the audit's reports")

var check = findings.Check{
	Name:     "accessibility",
	Baseline: "tools/baselines/iosaudit.txt",
	Header: `The iOS accessibility audit's baseline (tools/baselines, RFC 9.3): what each of Xcode's audit types finds today,
by the page's view. It only shrinks. mise run test:ios-l3 fails on a finding not listed here and on an entry found
less often than it says; go run ./tools/cmd/accessibility -shrink -yes lowers stale entries. Format: see tools/baselines.
contrast, dynamicType and textClipped are not judged yet: the run prints how they moved, and fails on nothing.`,
	Unjudged:    []string{"contrast", "dynamicType", "textClipped"},
	Section:     "accessibility",
	UnjudgedWhy: "the lead's ruling on V2-24, 2026-11-21: they join the gate once two runs from a fresh Simulator agree",
	Extra: func(root string) ([]string, []baselines.Finding, error) {
		pages, err := catalogue.ListPages(root)
		if err != nil {
			return nil, nil, err
		}
		reports, err := read(filepath.Join(root, filepath.FromSlash(*folder)))
		if err != nil {
			return nil, nil, err
		}
		return judge(pages, reports, scope.Lint.Accessibility)
	},
}

// report is what the audit wrote for one page in one variant.
type report struct {
	Page     string   `json:"page"`
	Variant  string   `json:"variant"`
	Rules    []string `json:"rules"`
	Findings []struct {
		Rule    string `json:"rule"`
		Message string `json:"message"`
	} `json:"findings"`
}

// read decodes every report in dir.
func read(dir string) ([]report, error) {
	paths, err := filepath.Glob(filepath.Join(dir, "*.json"))
	if err != nil || len(paths) == 0 {
		return nil, errors.Join(err, fmt.Errorf("%s holds no audit reports: run mise run test:ios-l3", dir))
	}
	var reports []report
	for _, path := range paths {
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		var r report
		if err := json.Unmarshal(data, &r); err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		reports = append(reports, r)
	}
	return reports, nil
}

// judge keys each report's findings by its page's view, less those of a view its rule keeps (lint.yml), and returns
// the rules the reports ran, which must agree; it fails on a report of a page the catalogue does not hold, and on a
// page the reports leave out or audited in other variants than the first page.
func judge(pages []catalogue.Page, reports []report, keep map[string]scope.Rule) ([]string, []baselines.Finding, error) {
	byName := map[string]catalogue.Page{}
	variants := map[string][]string{}
	for _, page := range pages {
		byName[page.Name] = page
		variants[page.Name] = nil
	}
	var rules []string
	var found []baselines.Finding
	for i, r := range reports {
		page, ok := byName[r.Page]
		if !ok {
			return nil, nil, fmt.Errorf("a report names page %q, which the catalogue does not hold", r.Page)
		}
		if i == 0 {
			rules = r.Rules
		} else if !slices.Equal(rules, r.Rules) {
			return nil, nil, fmt.Errorf("%s in %s ran rules %v, others %v", r.Page, r.Variant, r.Rules, rules)
		}
		variants[r.Page] = append(variants[r.Page], r.Variant)
		for _, f := range r.Findings {
			if keep[f.Rule].Holds(page.Declaration, page.File) {
				continue
			}
			found = append(found, baselines.Finding{
				Key:     baselines.Key{Rule: f.Rule, File: page.File, Scope: page.Declaration},
				Pos:     page.File,
				Message: r.Page + " in " + r.Variant + ": " + f.Message,
			})
		}
	}
	want := slices.Sorted(slices.Values(variants[pages[0].Name]))
	for _, page := range pages {
		if got := slices.Sorted(slices.Values(variants[page.Name])); !slices.Equal(got, want) {
			return nil, nil, fmt.Errorf("the audit ran %s in [%s], and %s in [%s]: run mise run test:ios-l3 whole",
				page.Name, strings.Join(got, " "), pages[0].Name, strings.Join(want, " "))
		}
	}
	return rules, found, nil
}

func main() {
	var opts findings.Options
	diff := flag.Bool("diff", false, "print how each rule moved since the merge base with -base, and judge nothing")
	base := flag.String("base", "main", "the branch -diff compares with, through its merge base")
	flag.BoolVar(&opts.DryRun, "dry-run", false, "print the baseline, and judge nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "also print the findings the baseline holds")
	flag.BoolVar(&opts.Shrink, "shrink", false, "lower stale baseline entries to what is found (writes only with -yes)")
	flag.BoolVar(&opts.Yes, "yes", false, "write the shrunk baseline")
	flag.Parse()
	if *diff {
		mergeBase, err := git.RunOutput("", "merge-base", "HEAD", *base)
		if err != nil {
			fmt.Fprintln(os.Stderr, "accessibility:", err)
			os.Exit(2)
		}
		opts.Diff = mergeBase
	}
	os.Exit(check.Run(".", nil, opts, os.Stdout, os.Stderr))
}
