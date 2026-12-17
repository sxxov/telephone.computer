package main

import (
	"slices"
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

// buildAuditReport returns a report of page in variant that ran every audit type, with each of found as rule: message.
func buildAuditReport(page, variant string, found ...string) report {
	r := report{Page: page, Variant: variant, Rules: slices.Clone(auditTypes)}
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
		buildAuditReport("Bubble", "light", "textClipped: Text clipped: Hi"),
		buildAuditReport("InboxList.Failed", "light"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := findings.Finding{Rule: "textClipped", Pos: "ios/Bubble.swift", Message: "Bubble in light: Text clipped: Hi"}
	if !slices.Equal(rules, auditTypes) || len(found) != 1 || found[0] != want {
		t.Errorf("judged rules %v and %+v, want %v and %+v", rules, found, auditTypes, want)
	}
}

// A rule that keeps a view (lint.yml) reports none of its findings there, and still reports them in every other view.
func TestAKeptViewReportsNothingUnderItsRule(t *testing.T) {
	t.Parallel()
	keep := map[string]scope.Rule{"textClipped": {Keep: []scope.Kept{{Name: "BubbleBoard", Path: "ios/Bubble.swift", Why: "w"}}}}
	_, found, err := judge(pages, []report{
		buildAuditReport("Bubble", "light", "textClipped: Text clipped: Hi", "contrast: Contrast failed: Hi"),
		buildAuditReport("InboxList.Failed", "light", "textClipped: Text clipped: Retry"),
	}, keep)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, f := range found {
		got = append(got, f.Rule+" "+f.Pos)
	}
	if want := "contrast ios/Bubble.swift, textClipped ios/InboxList.swift"; strings.Join(got, ", ") != want {
		t.Errorf("reported %v, want %s", got, want)
	}
}

// A run that left a page out, audited it in another variant, named a page the catalogue lacks, ran other rules on one
// page or left an audit type out everywhere fails, so no partial run passes.
func TestAPartialRunFails(t *testing.T) {
	t.Parallel()
	other := buildAuditReport("InboxList.Failed", "light")
	other.Rules = []string{"a"}
	noHits := []report{buildAuditReport("Bubble", "light"), buildAuditReport("InboxList.Failed", "light")}
	for i := range noHits {
		noHits[i].Rules = slices.DeleteFunc(noHits[i].Rules, func(rule string) bool { return rule == "hitRegion" })
	}
	cases := map[string]struct {
		reports []report
		want    string
	}{
		"a page left out":        {[]report{buildAuditReport("Bubble", "light")}, "the audit ran InboxList.Failed in []"},
		"another variant":        {[]report{buildAuditReport("Bubble", "light"), buildAuditReport("InboxList.Failed", "dark")}, "in [dark]"},
		"an unknown page":        {[]report{buildAuditReport("Composer", "light")}, `page "Composer"`},
		"other rules ran":        {[]report{buildAuditReport("Bubble", "light"), other}, "ran rules [a]"},
		"an audit type left out": {noHits, "not every audit type"},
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

func TestASelectedPageStillRequiresEveryVariant(t *testing.T) {
	t.Parallel()
	selected, err := selectAuditPages(pages, []string{"Bubble"})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := judge(selected, []report{buildAuditReport("Bubble", "light")}, nil, "light", "dark"); err == nil ||
		!strings.Contains(err.Error(), "want every catalogue variant") {
		t.Fatalf("judged with error %v, want a missing variant", err)
	}
	_, found, err := judge(selected, []report{
		buildAuditReport("Bubble", "light", "textClipped: Text clipped: Hi"),
		buildAuditReport("Bubble", "dark"),
	}, nil, "light", "dark")
	if err != nil || len(found) != 1 || found[0].Rule != "textClipped" {
		t.Errorf("judged with findings %v and error %v, want one textClipped finding", found, err)
	}
}
