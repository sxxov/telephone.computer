package catalogue

import (
	"slices"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
)

func TestChangedFilesSelectTheirCataloguePages(t *testing.T) {
	t.Parallel()
	const catalogueTests = "ios/Packages/DesignSystem/Catalogue/Tests/"
	component := scope.DesignSystem + "/Controls/Pill.swift"
	welcome := scope.Features + "/Welcome/WelcomeScreen.swift"
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		scope.DesignSystem + "/Catalogue/Catalogue.swift": `
protocol BoardSource {}
enum Catalogue {
	let boards = [
		CatalogueBoard("Pills", PillsBoard()),
		CatalogueBoard("Quiet", QuietBoard()),
	]
}
`,
		catalogueDirectory + "/Pages/CatalogueScreen.swift": `
CatalogueScreen("WelcomeScreen", "Ready", WelcomeReady()),
CatalogueScreen("NewScreen", "Live", NewLive()),
CatalogueScreen("OtherScreen", "Idle", OtherIdle()),
`,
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
	})

	tests := []struct {
		name     string
		files    []string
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
		{name: "other changes need no catalogue run", files: []string{"tools/cmd/accessibility/main.go"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			got, err := SelectPages(root, test.files)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got.Pages, test.pages) || got.Unmapped != test.unmapped {
				t.Errorf("selected %+v, want pages %v and unmapped file %q", got, test.pages, test.unmapped)
			}
		})
	}
}
