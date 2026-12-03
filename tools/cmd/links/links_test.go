package main

import (
	"os"
	"path/filepath"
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

// The check reads tracked Markdown, but none in a patched copy of an upstream module, whose links upstream wrote.
func TestTheCheckReadsNoPatchedCopy(t *testing.T) {
	t.Parallel()
	repo := fixture.NewRepo(t)
	repo.Commit("files", map[string]string{
		"readme.md":    "ours\n",
		"guide/one.md": "ours\n",
		"third_party/gen/example.com/up/README.md": "[gone](gone.md)\n",
	})
	fixture.Write(t, repo.Dir, map[string]string{"untracked.md": "a note\n"})
	if files, err := listMarkdown(repo.Dir); err != nil || !slices.Equal(files, []string{"guide/one.md", "readme.md"}) {
		t.Fatalf("listMarkdown = %v, %v; want ours alone, tracked", files, err)
	}
}

// A tracked symlink is not read: the file it reaches is checked where it is, and its links, read from the symlink's
// folder, would name files that are not there.
func TestRunReadsNoSymlink(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"readme.md": "[guide](guide/page.md)\n", "guide/page.md": "page\n"})
	if err := os.MkdirAll(filepath.Join(root, "mirror"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join("..", "readme.md"), filepath.Join(root, "mirror", "readme.md")); err != nil {
		t.Fatal(err)
	}
	var out, errs strings.Builder
	if code := run(root, []string{"guide/page.md", "mirror/readme.md", "readme.md"}, false, &out, &errs); code != 0 {
		t.Errorf("a tree with a symlinked readme: exit %d, stderr %q", code, errs.String())
	}
}
