package frontmatter_test

import (
	"maps"
	"testing"

	"telephone.computer/tools/internal/frontmatter"
)

// Parse reads what Format writes, keys and values trimmed and a value's own colons kept; empty values are left out.
func TestParseReadsWhatFormatWrites(t *testing.T) {
	t.Parallel()
	fields := map[string]string{"id": "V2-75", "title": "Keep tickets: in a tracker", "branch": ""}
	text := frontmatter.Format([]string{"id", "title", "branch"}, fields, "- **Goal.** One file.\n")
	if want := "---\nid: V2-75\ntitle: Keep tickets: in a tracker\n---\n- **Goal.** One file.\n"; text != want {
		t.Fatalf("Format wrote\n%s\nwant\n%s", text, want)
	}
	got, body, ok := frontmatter.Parse(text)
	if !ok || body != "- **Goal.** One file.\n" {
		t.Fatalf("Parse = %v, body %q, ok %v", got, body, ok)
	}
	delete(fields, "branch")
	if !maps.Equal(got, fields) {
		t.Fatalf("Parse = %v, want %v", got, fields)
	}
}

// Text with no opening line, or one never closed, has no frontmatter.
func TestParseRefusesTextWithoutFrontmatter(t *testing.T) {
	t.Parallel()
	for _, text := range []string{"", "# A recipe\n", "---\nname: x\n", " id: V2-75\n---\n"} {
		if _, _, ok := frontmatter.Parse(text); ok {
			t.Errorf("Parse(%q) found frontmatter", text)
		}
	}
}
