package main

import (
	"strings"
	"testing"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint/catalogue"
)

var pages = []catalogue.Page{
	{Name: "Bubble", File: "ios/Bubble.swift", Declaration: "BubbleBoard"},
	{Name: "InboxList.Failed", File: "ios/InboxList.swift", Declaration: "InboxListFailed"},
}

// buildAuditReport returns a report of page in variant that ran rules a and b, with each of found as rule: message.
func buildAuditReport(page, variant string, found ...string) report {
	r := report{Page: page, Variant: variant, Rules: []string{"a", "b"}}
	for _, f := range found {
		rule, message, _ := strings.Cut(f, ": ")
		r.Findings = append(r.Findings, struct {
			Rule    string `json:"rule"`
			Message string `json:"message"`
		}{rule, message})
	}
	return r
}

// A finding is reported under its rule at the file of its page's view, named by page and variant; the rules are the
// reports'.
func TestEachFindingSitsInItsPagesFile(t *testing.T) {
	t.Parallel()
	rules, found, err := judge(pages, []report{
		buildAuditReport("Bubble", "light", "a: Text clipped: Hi"),
		buildAuditReport("InboxList.Failed", "light"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := findings.Finding{Rule: "a", Pos: "ios/Bubble.swift", Message: "Bubble in light: Text clipped: Hi"}
	if strings.Join(rules, " ") != "a b" || len(found) != 1 || found[0] != want {
		t.Errorf("judged rules %v and %+v, want [a b] and %+v", rules, found, want)
	}
}

// A rule that keeps a view (lint.yml) reports none of its findings there, and still reports them in every other view.
func TestAKeptViewReportsNothingUnderItsRule(t *testing.T) {
	t.Parallel()
	keep := map[string]scope.Rule{"a": {Keep: []scope.Kept{{Name: "BubbleBoard", Path: "ios/Bubble.swift", Why: "w"}}}}
	_, found, err := judge(pages, []report{
		buildAuditReport("Bubble", "light", "a: Text clipped: Hi", "b: Contrast failed: Hi"),
		buildAuditReport("InboxList.Failed", "light", "a: Text clipped: Retry"),
	}, keep)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, f := range found {
		got = append(got, f.Rule+" "+f.Pos)
	}
	if want := "b ios/Bubble.swift, a ios/InboxList.swift"; strings.Join(got, ", ") != want {
		t.Errorf("reported %v, want %s", got, want)
	}
}

// A run that left a page out, audited it in another variant, named a page the catalogue lacks or ran other rules
// fails, so no partial run passes.
func TestAPartialRunFails(t *testing.T) {
	t.Parallel()
	other := buildAuditReport("InboxList.Failed", "light")
	other.Rules = []string{"a"}
	cases := map[string]struct {
		reports []report
		want    string
	}{
		"a page left out": {[]report{buildAuditReport("Bubble", "light")}, "the audit ran InboxList.Failed in []"},
		"another variant": {[]report{buildAuditReport("Bubble", "light"), buildAuditReport("InboxList.Failed", "dark")}, "in [dark]"},
		"an unknown page": {[]report{buildAuditReport("Composer", "light")}, `page "Composer"`},
		"other rules ran": {[]report{buildAuditReport("Bubble", "light"), other}, "ran rules [a]"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if _, _, err := judge(pages, c.reports, nil); err == nil || !strings.Contains(err.Error(), c.want) {
				t.Errorf("judged with error %v, want one holding %q", err, c.want)
			}
		})
	}
}
