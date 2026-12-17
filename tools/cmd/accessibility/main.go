// Command accessibility judges the iOS accessibility audit's findings. The audit
// (ios/Packages/DesignSystem/Catalogue/Audit) writes one report a page and variant into a folder, as test:ios-l3 has
// it do; each finding is reported under its audit type, at the file of the view its page shows (tools/lint/catalogue's
// Pages), less those of a view lint.yml keeps for its rule. It fails on any finding, and on a run that left a page out
// or audited one in other variants than the rest. A deliberate exception is a keep, with its why.
//
//	accessibility [-dry-run] [-verbose] [-findings folder] [-pages names]
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"telephone.computer/tools/internal/catalogue"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/rules"
	"telephone.computer/tools/internal/scope"
	previews "telephone.computer/tools/lint/catalogue"
)

// folder is where test:ios-l3 has the audit write its reports, from the repository's root.
var folder = flag.String("findings", ".build/ios-catalogue/audit", "the folder of the audit's reports")

var pageNames = flag.String("pages", "", "comma-separated catalogue pages to judge")

var check = rules.Check{
	Name:    "accessibility",
	Section: "accessibility",
	Extra: func(root string) ([]string, []findings.Finding, error) {
		pages, err := previews.ListPages(root)
		if err != nil {
			return nil, nil, err
		}
		reports, err := readReports(filepath.Join(root, filepath.FromSlash(*folder)))
		if err != nil {
			return nil, nil, err
		}
		if *pageNames == "" {
			return judge(pages, reports, scope.Lint.Accessibility)
		}
		pages, err = selectAuditPages(pages, strings.Split(*pageNames, ","))
		if err != nil {
			return nil, nil, err
		}
		variants, err := catalogue.ListVariants(root)
		if err != nil {
			return nil, nil, err
		}
		return judge(pages, reports, scope.Lint.Accessibility, variants...)
	},
}

func selectAuditPages(pages []previews.Page, names []string) ([]previews.Page, error) {
	wanted := map[string]bool{}
	for _, name := range names {
		wanted[name] = true
	}
	var selected []previews.Page
	for _, page := range pages {
		if wanted[page.Name] {
			selected = append(selected, page)
			delete(wanted, page.Name)
		}
	}
	if len(wanted) != 0 {
		return nil, fmt.Errorf("the catalogue does not hold requested pages %q", slices.Sorted(maps.Keys(wanted)))
	}
	return selected, nil
}

// auditTypes are every audit type Xcode has, by the rule name the reports give each: every one is judged, so a run
// that drops one, and with it every finding of its type, fails rather than passing quietly.
var auditTypes = []string{
	"contrast", "dynamicType", "elementDetection", "hitRegion", "sufficientElementDescription", "textClipped", "trait",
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

// readReports decodes every report in dir.
func readReports(dir string) ([]report, error) {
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

// judge places each report's findings at the file of its page's view, less those of a view its rule keeps (lint.yml),
// and returns the rules the reports ran, which must agree and be every one of auditTypes; it fails on a report of a
// page the catalogue does not hold, and on a page the reports leave out or audited in other variants than the first.
func judge(pages []previews.Page, reports []report, keep map[string]scope.Rule, expectedVariants ...string) ([]string, []findings.Finding, error) {
	byName := map[string]previews.Page{}
	variants := map[string][]string{}
	for _, page := range pages {
		byName[page.Name] = page
		variants[page.Name] = nil
	}
	var ran []string
	var found []findings.Finding
	for i, r := range reports {
		page, ok := byName[r.Page]
		if !ok {
			return nil, nil, fmt.Errorf("a report names page %q, which the catalogue does not hold", r.Page)
		}
		if i == 0 {
			ran = r.Rules
		} else if !slices.Equal(ran, r.Rules) {
			return nil, nil, fmt.Errorf("%s in %s ran rules %v, others %v", r.Page, r.Variant, r.Rules, ran)
		}
		variants[r.Page] = append(variants[r.Page], r.Variant)
		for _, f := range r.Findings {
			if keep[f.Rule].Keeps(page.Declaration, page.File) {
				continue
			}
			found = append(found, findings.Finding{
				Rule:    f.Rule,
				Pos:     page.File,
				Message: r.Page + " in " + r.Variant + ": " + f.Message,
			})
		}
	}
	if got := slices.Sorted(slices.Values(ran)); !slices.Equal(got, auditTypes) {
		return nil, nil, fmt.Errorf("the audit ran rules [%s], not every audit type [%s]", strings.Join(got, " "),
			strings.Join(auditTypes, " "))
	}
	want := slices.Sorted(slices.Values(variants[pages[0].Name]))
	if len(expectedVariants) != 0 {
		want = slices.Sorted(slices.Values(expectedVariants))
	}
	for _, page := range pages {
		if got := slices.Sorted(slices.Values(variants[page.Name])); !slices.Equal(got, want) {
			if len(expectedVariants) != 0 {
				return nil, nil, fmt.Errorf("the audit ran %s in %v, want every catalogue variant %v", page.Name, got, want)
			}
			return nil, nil, fmt.Errorf("the audit ran %s in [%s], and %s in [%s]: run mise run test:ios-l3 whole",
				page.Name, strings.Join(got, " "), pages[0].Name, strings.Join(want, " "))
		}
	}
	return ran, found, nil
}

func main() {
	var opts rules.Options
	opts.Register(flag.CommandLine)
	flag.Parse()
	os.Exit(check.Run(".", nil, opts, os.Stdout, os.Stderr))
}
