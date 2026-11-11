// Package frontmatter reads and writes the key: value lines between a Markdown file's opening --- and the next ---,
// the frontmatter that recipes, role files and tickets carry.
package frontmatter

import "strings"

// delimiter opens and closes the frontmatter, each on a line of its own.
const delimiter = "---"

// Parse returns the key: value lines between text's opening --- and the next ---, each key and value trimmed, and the
// text after that closing line. ok is false when text does not open with a --- line, or never closes it.
func Parse(text string) (fields map[string]string, body string, ok bool) {
	lines := strings.Split(text, "\n")
	if strings.TrimSpace(lines[0]) != delimiter {
		return nil, "", false
	}
	fields = map[string]string{}
	for i, l := range lines[1:] {
		if strings.TrimSpace(l) == delimiter {
			return fields, strings.Join(lines[i+2:], "\n"), true
		}
		if k, v, found := strings.Cut(l, ":"); found {
			fields[strings.TrimSpace(k)] = strings.TrimSpace(v)
		}
	}
	return nil, "", false
}

// Format writes fields as Parse reads them, in the order of keys and leaving out each key whose value is "", then
// body. Only the keys listed are written.
func Format(keys []string, fields map[string]string, body string) string {
	var b strings.Builder
	b.WriteString(delimiter + "\n")
	for _, k := range keys {
		if v := fields[k]; v != "" {
			b.WriteString(k + ": " + v + "\n")
		}
	}
	b.WriteString(delimiter + "\n")
	b.WriteString(body)
	return b.String()
}
