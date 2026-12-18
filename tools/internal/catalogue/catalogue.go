// Package catalogue selects the iOS L3 pages a change can affect so snapshots and audits can share the selection.
package catalogue

import (
	"errors"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"telephone.computer/tools/internal/scope"
	previews "telephone.computer/tools/lint/catalogue"
)

const catalogueDirectory = "ios/Packages/DesignSystem/Catalogue"

// An unmapped input calls for the full run, even when other changes have a narrower selection.
type Selection struct {
	Pages    []string
	Unmapped string
}

func SelectPages(root string, changed []string, mainScreenList string) (Selection, error) {
	files := slices.DeleteFunc(slices.Clone(changed), func(file string) bool {
		return !strings.HasPrefix(file, "ios/") && !strings.HasPrefix(file, "schema/design/")
	})
	if len(files) == 0 {
		return Selection{}, nil
	}
	selected := map[string]bool{}
	if slices.Contains(files, previews.ScreenListFile) && !selectScreenEntries(root, mainScreenList, selected) {
		return Selection{Unmapped: previews.ScreenListFile}, nil
	}
	pages, sources, err := previews.ReadPages(root)
	if err != nil {
		return Selection{}, err
	}
	references := indexReferences(sources)
	for _, file := range files {
		if file == previews.ScreenListFile {
			continue
		}
		matches, err := selectFile(root, file, pages, references)
		if err != nil {
			return Selection{}, err
		}
		if len(matches) == 0 {
			return Selection{Unmapped: file}, nil
		}
		for _, page := range matches {
			selected[page.Name] = true
		}
	}
	var names []string
	for _, page := range pages {
		if selected[page.Name] {
			names = append(names, page.Name)
		}
	}
	return Selection{Pages: names}, nil
}

func selectScreenEntries(root, mainScreenList string, selected map[string]bool) bool {
	mainEntries, mainSurrounding, ok := previews.ReadScreenList(mainScreenList)
	if !ok {
		return false
	}
	source, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(previews.ScreenListFile)))
	if err != nil {
		return false
	}
	entries, surrounding, ok := previews.ReadScreenList(string(source))
	if !ok || surrounding != mainSurrounding {
		return false
	}
	for name, entry := range entries {
		if mainEntries[name] != entry {
			selected[name] = true
		}
	}
	return true
}

func selectFile(root, file string, pages []previews.Page, references map[string][]string) ([]previews.Page, error) {
	area := findFeatureArea(file)
	ownsBoard := strings.HasPrefix(file, scope.DesignSystem+"/") &&
		slices.ContainsFunc(pages, func(page previews.Page) bool { return page.File == file })
	if ownsBoard || area != "" {
		reached := reachReferences(file, references)
		matches := listMatchingPages(pages, func(page previews.Page) bool { return reached[page.File] })
		if len(matches) != 0 {
			return matches, nil
		}
		// A removed file or a resource has no Swift declaration to follow within its feature.
		return listMatchingPages(pages, func(page previews.Page) bool { return findFeatureArea(page.File) == area }), nil
	}
	if strings.HasSuffix(file, "Tests.swift") &&
		(strings.HasPrefix(file, catalogueDirectory+"/Tests/") || strings.HasPrefix(file, catalogueDirectory+"/Audit/")) {
		source, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(file)))
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		words := indexReferenceIdentifiers(string(source))
		return listMatchingPages(pages, func(page previews.Page) bool {
			name, _, _ := strings.Cut(page.Name, ".")
			return words[name] || words[page.Declaration]
		}), nil
	}
	return listMatchingPages(pages, func(page previews.Page) bool { return matchesSnapshot(file, page.Name) }), nil
}

func findFeatureArea(file string) string {
	relative, ok := strings.CutPrefix(file, scope.Features+"/")
	area, _, nested := strings.Cut(relative, "/")
	if ok && nested && area != "Tests" {
		return area
	}
	return ""
}

func listMatchingPages(pages []previews.Page, match func(previews.Page) bool) []previews.Page {
	return slices.DeleteFunc(slices.Clone(pages), func(page previews.Page) bool { return !match(page) })
}

func matchesSnapshot(file, page string) bool {
	const snapshots = catalogueDirectory + "/Tests/__Snapshots__/"
	stem, png := strings.CutSuffix(path.Base(file), ".png")
	if !png {
		return false
	}
	if strings.Contains(page, ".") {
		return path.Dir(file) == snapshots+"ScreenSnapshotTests" && strings.HasPrefix(stem, page+"-")
	}
	name, _, ok := strings.Cut(stem, ".")
	return path.Dir(file) == snapshots+"BoardSnapshotTests" && ok && name == page
}
