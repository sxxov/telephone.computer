// Package catalogue holds the arch test over the iOS previews' lists, which name each preview's view by hand: every
// preview in the design system shows its component's board alone, which the catalogue lists
// (ios/Packages/DesignSystem/Sources/DesignSystem/Catalogue/Catalogue.swift), and every preview in the feature screens
// (ios/Packages/Features) shows one view of its own, which the catalogue's screens list
// (ios/Packages/DesignSystem/Catalogue/Pages/CatalogueScreen.swift), so the snapshot tests, which draw what the
// lists hold, draw what each preview shows. Swift lists no conformances at run time, so the test reads the previews'
// source. Android's previews need no list: Roborazzi's scanner finds each. ListPages reads the same lists for the pages
// the catalogue app opens, keyed by their views' declarations, which the iOS accessibility audit counts findings by.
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

	"telephone.computer/tools/internal/scope"
)

// catalogue is a folder of Swift previews, from the repository's root, and the file that lists what the snapshot tests
// draw of them, by the name the list goes by.
type catalogue struct {
	sources, file, list string
}

const ScreenListFile = "ios/Packages/DesignSystem/Catalogue/Pages/CatalogueScreen.swift"

// catalogues are the design system's boards, which the catalogue app shows, and the feature screens' previews.
var catalogues = []catalogue{
	{
		sources: scope.DesignSystem,
		file:    "ios/Packages/DesignSystem/Sources/DesignSystem/Catalogue/Catalogue.swift",
		list:    "Catalogue.boards",
	},
	{
		sources: scope.Features,
		file:    ScreenListFile,
		list:    "CatalogueScreen.all",
	},
}

var (
	// previewPattern finds a preview, and what follows it on its line.
	previewPattern = regexp.MustCompile(`#Preview\b(.*)`)
	// onePreviewPattern matches what follows a preview that shows one view of its own: ("Name") { NameBoard() }.
	onePreviewPattern = regexp.MustCompile(`^\("[^"]*"\)\s*\{\s*(\w+)\(\)\s*\}\s*$`)
	// listedPattern finds a view in a list, by its names and its view: CatalogueBoard("Name", NameBoard()),
	// CatalogueScreen("Name", "State", NameState()).
	listedPattern = regexp.MustCompile(`Catalogue(?:Board|Screen)\(((?:"[^"]*",\s*)+)(\w+)\(\)\)`)
	// quotedPattern finds one of a listed view's names.
	quotedPattern = regexp.MustCompile(`"([^"]*)"`)
)

// Page is one page the catalogue app opens, by the name it opens it by (a board's name, or a screen's preview as
// <Screen>.<State>), and the file and declaration of the view it shows, from the repository's root.
type Page struct {
	Name, File, Declaration string
}

// ListPages reads the catalogue's lists in root, the repository's root, and returns every page they hold, in their
// order, each with the declaration of its view among the list's sources.
func ListPages(root string) ([]Page, error) {
	pages, _, err := ReadPages(root)
	return pages, err
}

// ReadPages also gives the selection tool the Swift sources from which the page declarations were resolved.
func ReadPages(root string) ([]Page, map[string]string, error) {
	var pages []Page
	sources := map[string]string{}
	for _, c := range catalogues {
		list, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(c.file)))
		if err != nil {
			return nil, nil, err
		}
		files, err := readSwiftFiles(root, c.sources)
		if err != nil {
			return nil, nil, err
		}
		for _, match := range listedPattern.FindAllStringSubmatch(string(list), -1) {
			file, err := findDeclaring(files, match[2])
			if err != nil {
				return nil, nil, fmt.Errorf("%s: %w", c.list, err)
			}
			pages = append(pages, Page{Name: strings.Join(parseListedNames(match[1]), "."), File: file, Declaration: match[2]})
		}
		// A registration is a list entry, not a rendering dependency.
		delete(files, c.file)
		maps.Copy(sources, files)
	}
	return pages, sources, nil
}

func parseListedNames(arguments string) []string {
	var names []string
	for _, name := range quotedPattern.FindAllStringSubmatch(arguments, -1) {
		names = append(names, name[1])
	}
	return names
}

// ReadScreenList requires every line in the array to be accounted for before a change can narrow the run.
func ReadScreenList(source string) (entries map[string]string, surrounding string, ok bool) {
	const open = "\n    static let all = [\n"
	const close = "    ]\n"
	before, list, found := strings.Cut(source, open)
	if !found || strings.Contains(list, open) {
		return nil, "", false
	}
	body, after, found := strings.Cut(list, close)
	if !found || (body != "" && !strings.HasSuffix(body, "\n")) {
		return nil, "", false
	}

	entries = map[string]string{}
	for line := range strings.Lines(body) {
		entry, comma := strings.CutSuffix(strings.TrimSpace(line), ",")
		match := listedPattern.FindStringSubmatch(entry)
		if !comma || !strings.HasPrefix(entry, "CatalogueScreen(") || match == nil || match[0] != entry {
			return nil, "", false
		}
		names := parseListedNames(match[1])
		name := strings.Join(names, ".")
		if len(names) != 2 || strings.Count(name, ".") != 1 || strings.ContainsAny(name, "\\\r\n") || entries[name] != "" {
			return nil, "", false
		}
		entries[name] = entry
	}
	return entries, before + open + close + after, true
}

// findDeclaring returns the one file of files, Swift sources by their paths, that declares the struct view.
func findDeclaring(files map[string]string, view string) (string, error) {
	declaration := regexp.MustCompile(`(?m)^\s*(?:public\s+)?struct\s+` + regexp.QuoteMeta(view) + `\b`)
	var found []string
	for name, source := range files {
		if declaration.MatchString(source) {
			found = append(found, name)
		}
	}
	if len(found) != 1 {
		return "", fmt.Errorf("%s is declared in %d files, want 1: %v", view, len(found), slices.Sorted(slices.Values(found)))
	}
	return found[0], nil
}

// readSwiftFiles reads each Swift file under dir, a folder from the repository's root at root, by its path from the
// root.
func readSwiftFiles(root, dir string) (map[string]string, error) {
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
