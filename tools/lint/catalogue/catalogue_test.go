package catalogue

import (
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

// listProblems reports each preview in files, Swift sources by their paths, that shows no view of its own alone, or
// shows one that c's list, whose source is list, leaves out.
func listProblems(files map[string]string, c catalogue, list string) []string {
	views := map[string]bool{}
	for _, match := range listedPattern.FindAllStringSubmatch(list, -1) {
		views[match[2]] = true
	}
	var out []string
	for _, name := range slices.Sorted(maps.Keys(files)) {
		for i, line := range strings.Split(files[name], "\n") {
			found := previewPattern.FindStringSubmatch(line)
			if found == nil {
				continue
			}
			view := onePreviewPattern.FindStringSubmatch(found[1])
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
	screens := catalogue{list: "CatalogueScreen.all", file: "CatalogueScreen.swift"}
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
		{name: "a listed screen", catalogue: screens, source: `#Preview("TwoChats") { InboxListTwoChats() }`},
		{
			name: "a board the catalogue leaves out", catalogue: boards,
			source: "\n#Preview(\"Composer\") { ComposerBoard() }",
			want:   []string{"Board.swift:2: Catalogue.boards does not list ComposerBoard"},
		},
		{
			name: "a screen the list leaves out", catalogue: screens,
			source: `#Preview("Failed") { InboxListFailed() }`,
			want:   []string{"Board.swift:1: CatalogueScreen.all does not list InboxListFailed"},
		},
		{
			name: "a component, not its board", catalogue: boards,
			source: `#Preview("Bubble") { Bubble(.sample("Hi"), time: "09:41") }`,
			want:   []string{"Board.swift:1: a preview shows one view of its own"},
		},
		{
			name: "a screen drawn in the preview's own body", catalogue: screens,
			source: "#Preview(\"TwoChats\") {\n    var core = FakeCoreAPI()\n    return InboxList(core: core)\n}",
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
			got := listProblems(map[string]string{"Board.swift": c.source}, c.catalogue, list)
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
// feature screens shows one view of its own, and the catalogue's screens list it: so the snapshot tests draw each.
func TestEveryPreviewIsListedForASnapshot(t *testing.T) {
	t.Parallel()
	for _, c := range catalogues {
		t.Run(c.list, func(t *testing.T) {
			t.Parallel()
			list, err := os.ReadFile(fixture.FindOutside(t, c.file))
			if err != nil {
				t.Fatal(err)
			}
			files, err := readSwiftFiles(fixture.FindRepositoryRoot(t), c.sources)
			if err != nil {
				t.Fatal(err)
			}
			count := 0
			for _, source := range files {
				count += len(previewPattern.FindAllString(source, -1))
			}
			if count == 0 {
				t.Fatalf("%s has no preview: the test reads the wrong folder", c.sources)
			}
			for _, problem := range listProblems(files, c, string(list)) {
				t.Error(problem)
			}
		})
	}
}

// Every page the catalogue app opens names the one declaration of its view: a board's by its name, a screen's preview
// by <Screen>.<State>, the key the iOS audit's findings count under.
func TestEveryPageNamesTheDeclarationOfItsView(t *testing.T) {
	t.Parallel()
	pages, err := ListPages(fixture.FindRepositoryRoot(t))
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]Page{
		"ReplySheet": {
			Name: "ReplySheet", Declaration: "ReplySheetBoard",
			File: "ios/Packages/DesignSystem/Sources/DesignSystem/Conversation/ReplySheet.swift",
		},
		"ChatsScreen.OneScreen": {
			Name: "ChatsScreen.OneScreen", Declaration: "ChatsScreenOneScreen",
			File: "ios/Packages/Features/Chats/ChatsScreen.swift",
		},
	}
	for _, page := range pages {
		if w, ok := want[page.Name]; ok && page != w {
			t.Errorf("page %s is %+v, want %+v", page.Name, page, w)
		}
		delete(want, page.Name)
	}
	if len(want) > 0 {
		t.Errorf("pages leave out %v", slices.Sorted(maps.Keys(want)))
	}
}
