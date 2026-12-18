package catalogue

import (
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
)

func TestChangedFilesSelectTheirCataloguePages(t *testing.T) {
	t.Parallel()
	const catalogueTests = "ios/Packages/DesignSystem/Catalogue/Tests/"
	const screenListFile = catalogueDirectory + "/Pages/CatalogueScreen.swift"
	const newEntry = "        CatalogueScreen(\"NewScreen\", \"Live\", NewLive()),\n"
	const screenList = `import SwiftUI

struct CatalogueScreen {
    static let all = [
        CatalogueScreen("WelcomeScreen", "Ready", WelcomeReady()),
` + newEntry + `        CatalogueScreen("OtherScreen", "Idle", OtherIdle()),
    ]
}
`
	component := scope.DesignSystem + "/Controls/Pill.swift"
	welcome := scope.Features + "/Welcome/WelcomeScreen.swift"
	sources := map[string]string{
		scope.DesignSystem + "/Catalogue/Catalogue.swift": `
protocol BoardSource {}
enum Catalogue {
	let boards = [
		CatalogueBoard("Pills", PillsBoard()),
		CatalogueBoard("Quiet", QuietBoard()),
	]
}
`,
		screenListFile: screenList,
		component: `
public struct Pill: View {}
struct PillsBoard: BoardSource {}
`,
		scope.DesignSystem + "/Feedback/Quiet.swift": `struct QuietBoard: BoardSource {}`,
		scope.DesignSystem + "/Controls/Badge.swift": `
public struct Badge: View { var body: some View { Pill() } }
`,
		welcome: `
public struct WelcomeScreen: View { var body: some View { Pill() } }
public struct WelcomeReady: View { var body: some View { WelcomeScreen() } }
`,
		scope.Features + "/Welcome/NewScreen.swift": `
public struct NewLive: View { var body: some View { StatusBadge() } }
extension Array {}
`,
		scope.Features + "/Welcome/StatusBadge.swift": `
struct StatusBadge: View { var body: some View { Badge() } }
`,
		scope.Features + "/Other/OtherScreen.swift": `
public struct OtherIdle: View { var body: some View { PillLabel(Array<Int>()) } }
`,
		catalogueTests + "WelcomeScreenTests.swift": `let view = WelcomeScreen()`,
	}

	tests := []struct {
		name     string
		files    []string
		mainList string
		workList string
		pages    []string
		unmapped string
	}{
		{
			name:  "a component reaches its board and screens through other views",
			files: []string{component},
			pages: []string{"Pills", "WelcomeScreen.Ready", "NewScreen.Live"},
		},
		{
			name:  "a screen file reaches its own previews",
			files: []string{welcome},
			pages: []string{"WelcomeScreen.Ready"},
		},
		{
			name:  "a preview test names the screen it draws",
			files: []string{catalogueTests + "WelcomeScreenTests.swift"},
			pages: []string{"WelcomeScreen.Ready"},
		},
		{
			name: "each image names its board or screen state",
			files: []string{
				catalogueTests + "__Snapshots__/BoardSnapshotTests/Pills.1-dark.png",
				catalogueTests + "__Snapshots__/ScreenSnapshotTests/NewScreen.Live-light.png",
			},
			pages: []string{"Pills", "NewScreen.Live"},
		},
		{
			name:     "one unmapped iOS file requires the full catalogue",
			files:    []string{component, "ios/catalogue.yml"},
			unmapped: "ios/catalogue.yml",
		},
		{
			name:     "schema design tokens require the full catalogue",
			files:    []string{"schema/design/tokens.yaml"},
			unmapped: "schema/design/tokens.yaml",
		},
		{
			name:     "one added screen entry selects that screen alone",
			files:    []string{screenListFile},
			mainList: strings.Replace(screenList, newEntry, "", 1),
			pages:    []string{"NewScreen.Live"},
		},
		{
			name:     "a changed entry selects that screen",
			files:    []string{screenListFile},
			mainList: strings.Replace(screenList, "NewLive()", "FormerLive()", 1),
			pages:    []string{"NewScreen.Live"},
		},
		{
			name:     "a removed entry selects nothing",
			files:    []string{screenListFile},
			mainList: screenList,
			workList: strings.Replace(screenList, newEntry, "", 1),
		},
		{
			name:     "an edit outside the entries runs everything",
			files:    []string{screenListFile},
			mainList: strings.Replace(screenList, newEntry, "", 1),
			workList: strings.Replace(screenList, "import SwiftUI", "import Features\nimport SwiftUI", 1),
			unmapped: screenListFile,
		},
		{
			name:     "an unreadable entry on main runs everything",
			files:    []string{screenListFile},
			mainList: strings.Replace(screenList, "NewLive()", "NewLive(value: 1)", 1),
			unmapped: screenListFile,
		},
		{
			name:     "an unreadable entry in the worktree runs everything",
			files:    []string{screenListFile},
			mainList: screenList,
			workList: strings.Replace(screenList, "NewLive()", "NewLive(value: 1)", 1),
			unmapped: screenListFile,
		},
		{
			name:     "an unavailable screen list on main runs everything",
			files:    []string{screenListFile},
			unmapped: screenListFile,
		},
		{name: "other changes need no catalogue run", files: []string{"tools/cmd/accessibility/main.go"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			root := t.TempDir()
			fixture.Write(t, root, sources)
			if test.workList != "" {
				fixture.Write(t, root, map[string]string{screenListFile: test.workList})
			}
			got, err := SelectPages(root, test.files, test.mainList)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got.Pages, test.pages) || got.Unmapped != test.unmapped {
				t.Errorf("selected %+v, want pages %v and unmapped file %q", got, test.pages, test.unmapped)
			}
		})
	}
}
