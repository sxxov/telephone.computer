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

// catalogueFile lists the boards the catalogue app shows and the snapshot tests draw, from the repository's root.
const catalogueFile = "ios/Packages/DesignSystem/Sources/DesignSystem/Catalogue/Catalogue.swift"

// sources is the design system's Swift, whose previews the test reads, from the repository's root.
const sources = "ios/Packages/DesignSystem/Sources/DesignSystem"

var (
	// preview is a preview, and what follows it on its line.
	preview = regexp.MustCompile(`#Preview\b(.*)`)
	// boardPreview is what follows a preview that shows a board alone: ("Name") { NameBoard() }.
	boardPreview = regexp.MustCompile(`^\("[^"]*"\)\s*\{\s*(\w+)\(\)\s*\}\s*$`)
	// listed is a board in the catalogue's list: CatalogueBoard("Name", NameBoard()).
	listed = regexp.MustCompile(`CatalogueBoard\("[^"]*",\s*(\w+)\(\)\)`)
)

// problems reports each preview in files, Swift sources by their paths, that shows no board alone, or shows a board
// that catalogue, the catalogue's source, does not list.
func problems(files map[string]string, catalogue string) []string {
	boards := map[string]bool{}
	for _, match := range listed.FindAllStringSubmatch(catalogue, -1) {
		boards[match[1]] = true
	}
	var out []string
	for _, name := range slices.Sorted(maps.Keys(files)) {
		for i, line := range strings.Split(files[name], "\n") {
			found := preview.FindStringSubmatch(line)
			if found == nil {
				continue
			}
			board := boardPreview.FindStringSubmatch(found[1])
			switch {
			case board == nil:
				out = append(out, fmt.Sprintf("%s:%d: a design system preview shows its board alone, on one line: "+
					"#Preview(\"<Name>\") { <Name>Board() }", name, i+1))
			case !boards[board[1]]:
				out = append(out, fmt.Sprintf("%s:%d: Catalogue.boards does not list %s, so no snapshot draws it: "+
					"add it to %s", name, i+1, board[1], catalogueFile))
			}
		}
	}
	return out
}

// A preview of a board the catalogue lists passes; one of a board it leaves out, or of anything but a board alone,
// is reported at its line.
func TestEachPreviewWithNoListedBoardIsReported(t *testing.T) {
	t.Parallel()
	catalogue := `[CatalogueBoard("Bubble", BubbleBoard()), CatalogueBoard("Suggestions", SuggestionGroupBoard())]`
	cases := []struct {
		name   string
		source string
		want   []string
	}{
		{name: "a listed board", source: "#if DEBUG\n    #Preview(\"Bubble\") { BubbleBoard() }\n#endif"},
		{name: "a listed board under another name", source: `#Preview("Suggestions") { SuggestionGroupBoard() }`},
		{name: "no preview", source: "/// Its preview is its board.\nstruct Bubble {}"},
		{
			name:   "a board the catalogue leaves out",
			source: "\n#Preview(\"Composer\") { ComposerBoard() }",
			want:   []string{"Board.swift:2: Catalogue.boards does not list ComposerBoard"},
		},
		{
			name:   "a component, not its board",
			source: `#Preview("Bubble") { Bubble(.sample("Hi"), time: "09:41") }`,
			want:   []string{"Board.swift:1: a design system preview shows its board alone"},
		},
		{
			name:   "a board over lines",
			source: "#Preview(\"Bubble\") {\n    BubbleBoard()\n}",
			want:   []string{"Board.swift:1: a design system preview shows its board alone"},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			got := problems(map[string]string{"Board.swift": c.source}, catalogue)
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

// Every preview in the design system shows its board alone, and the catalogue lists that board, so the snapshot tests
// draw it.
func TestEveryDesignSystemPreviewIsACatalogueBoard(t *testing.T) {
	t.Parallel()
	catalogue, err := os.ReadFile(fixture.Outside(t, catalogueFile))
	if err != nil {
		t.Fatal(err)
	}
	files, err := swiftFiles(fixture.RepositoryRoot(t), sources)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, source := range files {
		count += len(preview.FindAllString(source, -1))
	}
	if count == 0 {
		t.Fatalf("%s has no preview: the test reads the wrong folder", sources)
	}
	for _, problem := range problems(files, string(catalogue)) {
		t.Error(problem)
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
