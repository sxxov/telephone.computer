package llm

import (
	"testing"

	"telephone.computer/shared/sensitive"
)

// A text is cut by its measure, never inside a rune. In a request body its JSON is a string inside JSON, so a quote
// takes four bytes, a newline three and a CJK character its three; as text, each rune takes its UTF-8 bytes.
func TestCutCountsEachRuneByItsMeasure(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		text, want string
		most       int
		measure    Measure
	}{
		"a text that fits the body":          {`a"b`, `a"b`, 6, BodyBytes},
		"a quote takes four of the body":     {`a"b`, `a"`, 5, BodyBytes},
		"a newline takes three of the body":  {"a\nbc", "a\nb", 5, BodyBytes},
		"a CJK character, three of the body": {"明天见", "明天", 8, BodyBytes},
		"a quote takes one of the text":      {`a"b`, `a"b`, 3, TextBytes},
		"a CJK character, three of the text": {"明天见", "明", 5, TextBytes},
		"a text that fits":                   {"明天", "明天", 6, TextBytes},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, cut := CutToMeasure(sensitive.NewText(tc.text), tc.most, tc.measure)
			if sensitive.RevealText(got) != tc.want || cut != (tc.text != tc.want) {
				t.Errorf("CutToMeasure(%q, %d, %v) = %q, %v; want %q", tc.text, tc.most, tc.measure, sensitive.RevealText(got), cut,
					tc.want)
			}
		})
	}
}
