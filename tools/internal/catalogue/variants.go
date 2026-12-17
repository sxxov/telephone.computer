package catalogue

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

var variantPattern = regexp.MustCompile(`(?m)^[ \t]*Variant\(name: "([^"]+)",`)

// ListVariants uses the same names as the Swift runners so a selected audit must cover every variant.
func ListVariants(root string) ([]string, error) {
	const file = catalogueDirectory + "/Pages/Variant.swift"
	source, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(file)))
	if err != nil {
		return nil, err
	}
	var names []string
	for _, match := range variantPattern.FindAllSubmatch(source, -1) {
		names = append(names, string(match[1]))
	}
	if len(names) == 0 {
		return nil, fmt.Errorf("%s lists no catalogue variants", file)
	}
	return names, nil
}
