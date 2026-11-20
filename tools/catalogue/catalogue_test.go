package catalogue

import (
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

// catalogue is a folder of Swift previews, from the repository's root, and the file that lists what the snapshot tests
// draw of them, by the name the list goes by.
type catalogue struct {
	sources, file, list string
}

// catalogues are the design system's boards, which the catalogue app shows, and the feature screens' previews.
var catalogues = []catalogue{
	{
		sources: "ios/Packages/DesignSystem/Sources/DesignSystem",
		file:    "ios/Packages/DesignSystem/Sources/DesignSystem/Catalogue/Catalogue.swift",
		list:    "Catalogue.boards",
	},
	{
		sources: "ios/Packages/Features",
		file:    "ios/Packages/DesignSystem/Catalogue/Tests/ScreenSnapshotTests.swift",
		list:    "ScreenSnapshotTests.screens",
	},
}

var (
	// preview is a preview, and what follows it on its line.
	preview = regexp.MustCompile(`#Preview\b(.*)`)
	// onePreview is what follows a preview that shows one view of its own: ("Name") { NameBoard() }.
	onePreview = regexp.MustCompile(`^\("[^"]*"\)\s*\{\s*(\w+)\(\)\s*\}\s*$`)
	// listed is a view in a list: CatalogueBoard("Name", NameBoard()), CatalogueScreen("Name", "State", NameState()).
	listed = regexp.MustCompile(`Catalogue(?:Board|Screen)\((?:"[^"]*",\s*)+(\w+)\(\)\)`)
)

// problems reports each preview in files, Swift sources by their paths, that shows no view of its own alone, or shows
// one that c's list, whose source is list, leaves out.
func problems(files map[string]string, c catalogue, list string) []string {
	views := map[string]bool{}
	for _, match := range listed.FindAllStringSubmatch(list, -1) {
		views[match[1]] = true
	}
	var out []string
	for _, name := range slices.Sorted(maps.Keys(files)) {
		for i, line := range strings.Split(files[name], "\n") {
			found := preview.FindStringSubmatch(line)
			if found == nil {
				continue
			}
			view := onePreview.FindStringSubmatch(found[1])
			switch {
			case view == nil:
				out = append(out, fmt.Sprintf("%s:%d: a preview shows one view of its own, which its snapshot draws too, "+
					"on one line: #Preview(\"<Name>\") { <View>() }", name, i+1))
			case !views[view[1]]:
				out = append(out, fmt.Sprintf("%s:%d: %s does not list %s, so no snapshot draws it: add it to %s",
					name, i+1, c.list, view[1], c.file))
			}
		}
	}
	return out
}

// A preview of a board or a screen its list holds passes; one its list leaves out, or of anything but one view of its
// own, is reported at its line.
func TestEachPreviewItsListLeavesOutIsReported(t *testing.T) {
	t.Parallel()
	boards := catalogue{list: "Catalogue.boards", file: "Catalogue.swift"}
	screens := catalogue{list: "ScreenSnapshotTests.screens", file: "ScreenSnapshotTests.swift"}
	list := `[CatalogueBoard("Bubble", BubbleBoard()), CatalogueBoard("Suggestions", SuggestionGroupBoard())]
		[CatalogueScreen("InboxList", "TwoChats", InboxListTwoChats())]`
	cases := []struct {
		name      string
		catalogue catalogue
		source    string
		want      []string
	}{
		{name: "a listed board", catalogue: boards, source: "#if DEBUG\n    #Preview(\"Bubble\") { BubbleBoard() }\n#endif"},
		{
			name: "a listed board under another name", catalogue: boards,
			source: `#Preview("Suggestions") { SuggestionGroupBoard() }`,
		},
		{name: "no preview", catalogue: boards, source: "/// Its preview is its board.\nstruct Bubble {}"},
		{name: "a listed screen", catalogue: screens, source: `#Preview("Two chats, from a fake") { InboxListTwoChats() }`},
		{
			name: "a board the catalogue leaves out", catalogue: boards,
			source: "\n#Preview(\"Composer\") { ComposerBoard() }",
			want:   []string{"Board.swift:2: Catalogue.boards does not list ComposerBoard"},
		},
		{
			name: "a screen the list leaves out", catalogue: screens,
			source: `#Preview("A stream that failed") { InboxListFailed() }`,
			want:   []string{"Board.swift:1: ScreenSnapshotTests.screens does not list InboxListFailed"},
		},
		{
			name: "a component, not its board", catalogue: boards,
			source: `#Preview("Bubble") { Bubble(.sample("Hi"), time: "09:41") }`,
			want:   []string{"Board.swift:1: a preview shows one view of its own"},
		},
		{
			name: "a screen drawn in the preview's own body", catalogue: screens,
			source: "#Preview(\"Two chats\") {\n    var core = FakeCoreAPI()\n    return InboxList(core: core)\n}",
			want:   []string{"Board.swift:1: a preview shows one view of its own"},
		},
		{
			name: "a board over lines", catalogue: boards,
			source: "#Preview(\"Bubble\") {\n    BubbleBoard()\n}",
			want:   []string{"Board.swift:1: a preview shows one view of its own"},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			got := problems(map[string]string{"Board.swift": c.source}, c.catalogue, list)
			if len(got) != len(c.want) {
				t.Fatalf("problems are %q, want %d starting %q", got, len(c.want), c.want)
			}
			for i, want := range c.want {
				if !strings.HasPrefix(got[i], want) {
					t.Errorf("problem %d is %q, want it to start %q", i, got[i], want)
				}
			}
		})
	}
}

// Every preview in the design system shows its board alone, and the catalogue lists that board; every preview in the
// feature screens shows one view of its own, and the screen snapshots list it: so the snapshot tests draw each.
func TestEveryPreviewIsListedForASnapshot(t *testing.T) {
	t.Parallel()
	for _, c := range catalogues {
		t.Run(c.list, func(t *testing.T) {
			t.Parallel()
			list, err := os.ReadFile(fixture.Outside(t, c.file))
			if err != nil {
				t.Fatal(err)
			}
			files, err := swiftFiles(fixture.RepositoryRoot(t), c.sources)
			if err != nil {
				t.Fatal(err)
			}
			count := 0
			for _, source := range files {
				count += len(preview.FindAllString(source, -1))
			}
			if count == 0 {
				t.Fatalf("%s has no preview: the test reads the wrong folder", c.sources)
			}
			for _, problem := range problems(files, c, string(list)) {
				t.Error(problem)
			}
		})
	}
}

// swiftFiles reads each Swift file under dir, a folder from the repository's root at root, by its path from the root.
func swiftFiles(root, dir string) (map[string]string, error) {
	files := map[string]string{}
	walked := filepath.Join(root, filepath.FromSlash(dir))
	err := filepath.WalkDir(walked, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || filepath.Ext(path) != ".swift" {
			return err
		}
		source, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		name, err := filepath.Rel(root, path)
		files[filepath.ToSlash(name)] = string(source)
		return err
	})
	return files, err
}
