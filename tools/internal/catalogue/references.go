package catalogue

import (
	"regexp"
	"strings"

	"telephone.computer/tools/internal/scope"
)

var (
	identifierPattern  = regexp.MustCompile(`\b[A-Za-z_][A-Za-z0-9_]*\b`)
	lineCommentPattern = regexp.MustCompile(`(?m)^[ \t]*//.*$`)
	typePattern        = regexp.MustCompile(`(?m)^[ \t]*(?:\w+[ \t]+)*(?:struct|class|enum|actor|protocol|typealias|extension)[ \t]+([A-Za-z_]\w*)`)
	globalPattern      = regexp.MustCompile(`(?m)^(?:\w+[ \t]+)*(?:func|var|let|macro)[ \t]+([A-Za-z_]\w*)`)
)

func indexReferenceIdentifiers(source string) map[string]bool {
	words := map[string]bool{}
	for _, word := range identifierPattern.FindAllString(lineCommentPattern.ReplaceAllString(source, ""), -1) {
		words[word] = true
	}
	return words
}

// File-level references cover composed views and preview helpers. A name shared by several
// declarations can add pages, since resolving it would require compiling the Swift first.
func indexReferences(sources map[string]string) map[string][]string {
	uses := map[string][]string{}
	for file, source := range sources {
		for word := range indexReferenceIdentifiers(source) {
			uses[word] = append(uses[word], file)
		}
	}
	references := map[string][]string{}
	for file, source := range sources {
		area := findFeatureArea(file)
		if area == "" && strings.HasPrefix(file, scope.Features+"/") {
			continue
		}
		for _, declarations := range []*regexp.Regexp{typePattern, globalPattern} {
			for _, match := range declarations.FindAllStringSubmatch(source, -1) {
				for _, user := range uses[match[1]] {
					// Feature modules import DesignSystem and CoreClient. They share no local extensions.
					if area == "" || area == findFeatureArea(user) {
						references[file] = append(references[file], user)
					}
				}
			}
		}
	}
	return references
}

func reachReferences(file string, references map[string][]string) map[string]bool {
	reached := map[string]bool{file: true}
	queue := []string{file}
	for i := 0; i < len(queue); i++ {
		for _, dependent := range references[queue[i]] {
			if !reached[dependent] {
				reached[dependent] = true
				queue = append(queue, dependent)
			}
		}
	}
	return reached
}
