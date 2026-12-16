package tasks_test

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"

	"telephone.computer/tools/internal/mise"
)

// xcodegenSpec is what the inputs rule reads of an XcodeGen spec: the specs it includes, its local packages and its
// schemes' test targets.
type xcodegenSpec struct {
	Include  []any `yaml:"include"`
	Packages map[string]struct {
		Path string `yaml:"path"`
	} `yaml:"packages"`
	Schemes map[string]struct {
		Test struct {
			Targets []any `yaml:"targets"`
		} `yaml:"test"`
	} `yaml:"schemes"`
}

// specTests is a spec's schemes' test targets: each package test target's package folder, from the root, by the
// target's name; and a scheme's other test targets by name, with no folder.
type specTests map[string]string

// readSpec reads the XcodeGen spec at file, from the root: the files it includes, and its schemes' test targets.
func readSpec(tr tree, file string) (includes []string, tests specTests, err error) {
	data, err := os.ReadFile(filepath.Join(tr.root, filepath.FromSlash(file)))
	if err != nil {
		return nil, nil, err
	}
	var spec xcodegenSpec
	if err := yaml.Unmarshal(data, &spec); err != nil {
		return nil, nil, fmt.Errorf("%s: %w", file, err)
	}
	dir := path.Dir(file)
	for _, entry := range spec.Include {
		switch entry := entry.(type) {
		case string:
			includes = append(includes, path.Join(dir, entry))
		case map[string]any:
			if at, ok := entry["path"].(string); ok {
				includes = append(includes, path.Join(dir, at))
			}
		}
	}
	tests = specTests{}
	for _, scheme := range spec.Schemes {
		for _, entry := range scheme.Test.Targets {
			name := ""
			switch entry := entry.(type) {
			case string:
				name = entry
			case map[string]any:
				if pkg, ok := entry["package"].(string); ok {
					owner, target, _ := strings.Cut(pkg, "/")
					local, ok := spec.Packages[owner]
					if !ok || local.Path == "" {
						return nil, nil, fmt.Errorf("%s: test target %s is in %s, which is no local package", file,
							target, owner)
					}
					tests[target] = path.Join(dir, local.Path)
					continue
				}
				name, _ = entry["name"].(string)
			}
			tests[name] = ""
		}
	}
	return includes, tests, nil
}

// listSpecs returns the XcodeGen specs a task's run line generates a project from (xcodegen generate --spec).
func listSpecs(tr tree, task mise.Task) []string {
	var specs []string
	for _, words := range listWords(tr, task) {
		for i, word := range words[:max(0, len(words)-1)] {
			if word == "--spec" && slices.Contains(words[:i], "xcodegen") {
				specs = append(specs, filepath.ToSlash(findRelativePath(tr.root, resolveFrom(tr.root, task.Dir,
					words[i+1]))))
			}
		}
	}
	return specs
}
