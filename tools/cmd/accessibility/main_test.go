package main

import (
	"strings"
	"testing"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint/catalogue"
)

var pages = []catalogue.Page{
	{Name: "Bubble", File: "ios/Bubble.swift", Declaration: "BubbleBoard"},
	{Name: "InboxList.Failed", File: "ios/InboxList.swift", Declaration: "InboxListFailed"},
}

// buildAuditReport returns a report of page in variant that ran rules a and b, with each of findings as rule: message.
func buildAuditReport(page, variant string, findings ...string) report {
	r := report{Page: page, Variant: variant, Rules: []string{"a", "b"}}
	for _, f := range findings {
		rule, message, _ := strings.Cut(f, ": ")
		r.Findings = append(r.Findings, struct {
			Rule    string `json:"rule"`
			Message string `json:"message"`
		}{rule, message})
	}
	return r
}

// A finding counts under its rule in its page's view, named by page and variant; the rules are the reports'.
func TestEachFindingCountsInItsPagesView(t *testing.T) {
	t.Parallel()
	rules, found, err := judge(pages, []report{
		buildAuditReport("Bubble", "light", "a: Text clipped: Hi"),
		buildAuditReport("InboxList.Failed", "light"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := baselines.Finding{
		Key: baselines.Key{Rule: "a", File: "ios/Bubble.swift", Scope: "BubbleBoard"}, Pos: "ios/Bubble.swift",
		Message: "Bubble in light: Text clipped: Hi",
	}
	if strings.Join(rules, " ") != "a b" || len(found) != 1 || found[0] != want {
		t.Errorf("judged rules %v and %+v, want [a b] and %+v", rules, found, want)
	}
}

// A rule that keeps a view (lint.yml) counts none of its findings there, and still counts them in every other view.
func TestAKeptViewCountsNothingUnderItsRule(t *testing.T) {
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
		got = append(got, f.Rule+" "+f.Scope)
	}
	if want := "b BubbleBoard, a InboxListFailed"; strings.Join(got, ", ") != want {
		t.Errorf("counted %v, want %s", got, want)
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
