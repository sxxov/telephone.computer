package main

import (
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

func TestExtract(t *testing.T) {
	text := strings.Join([]string{
		"See [the plan](plan.md#v1-06) and ![a shot](img/a%20b.png).",          // 1: two links, anchor and escape
		"[root](/readme.md), [web](https://example.com), [mail](mailto:x@y.z)", // 2: one root-relative link
		"[anchor](#section) and `[code](not/a/link.md)`",                       // 3: none
		"```",                     // 4
		"[fenced](not/a/link.md)", // 5: none, fenced
		"```",                     // 6
		"[ref]: ../up.md",         // 7: a reference definition
		"[spaced](<with space.md>) [query](q.md?x=1)", // 8: two links
	}, "\n")
	var got []string
	for _, link := range Extract("guide/page.md", text) {
		got = append(got, link.Pos+" "+link.Path)
	}
	want := []string{
		"guide/page.md:1 guide/plan.md",
		"guide/page.md:1 guide/img/a b.png",
		"guide/page.md:2 readme.md",
		"guide/page.md:7 up.md",
		"guide/page.md:8 guide/with space.md",
		"guide/page.md:8 guide/q.md",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("Extract =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

// A good tree passes and a bad link fails, naming its file and line.
func TestRun(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"readme.md":     "[guide](guide/page.md) and [folder](guide/)\n",
		"guide/page.md": "[back](../readme.md#top)\n",
	})
	var out, errs strings.Builder
	if code := run(root, []string{"readme.md", "guide/page.md"}, false, &out, &errs); code != 0 {
		t.Fatalf("good tree: exit %d, %s", code, errs.String())
	}
	fixture.Write(t, root, map[string]string{"guide/page.md": "[back](../readme.md)\n\n[gone](gone.md)\n"})
	out.Reset()
	if code := run(root, []string{"readme.md", "guide/page.md"}, false, &out, &errs); code != 1 ||
		!strings.Contains(errs.String(), "guide/page.md:3: broken link to gone.md") {
		t.Fatalf("bad link: exit %d, stderr %q", code, errs.String())
	}
}
