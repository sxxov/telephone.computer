package replay

import (
	"strings"
	"testing"
	"unicode"

	"go.mau.fi/whatsmeow/types"
)

func scriptOf(r rune) string {
	for name, table := range unicode.Scripts {
		if unicode.Is(table, r) {
			return name
		}
	}
	return ""
}

// Text keeps its length in runes, its script letter by letter, its case,
// spaces and punctuation (so WhatsApp's formatting markers survive), and an
// emoji stays an emoji; no letter of the original is left.
func TestTextBecomesFillerOfTheSameLengthInTheSameScript(t *testing.T) {
	t.Parallel()
	for _, text := range []string{
		"Hello, *world*! _see_ ~you~ ```at 8```", "你好，明天见", "Привет, мир", "مرحبا ١٢٣",
		"नमस्ते दुनिया", "Selamat pagi 🎉👍🏽", "Ünïcödé façade",
	} {
		got := []rune(NewScrubber(testKey, testBase).text(text))
		want := []rune(text)
		if len(got) != len(want) {
			t.Fatalf("%q became %q: a different length", text, string(got))
		}
		for _, word := range strings.FieldsFunc(text, func(r rune) bool { return !unicode.IsLetter(r) }) {
			if len([]rune(word)) > 2 && strings.Contains(string(got), word) {
				t.Errorf("%q: the word %q survived in %q", text, word, string(got))
			}
		}
		for i, r := range want {
			switch {
			case isEmoji(r):
				if got[i] != fillerEmoji {
					t.Errorf("%q: emoji %q became %q", text, r, got[i])
				}
			case unicode.IsLetter(r) || unicode.IsMark(r) || unicode.IsNumber(r):
				if scriptOf(got[i]) != scriptOf(r) || unicode.IsUpper(got[i]) != unicode.IsUpper(r) {
					t.Errorf("%q: %q became %q, in another script or case", text, r, got[i])
				}
			default:
				if got[i] != r {
					t.Errorf("%q: punctuation %q became %q", text, r, got[i])
				}
			}
		}
	}
}

// A JID keeps its server, agent and device; its user maps, run by run, the
// same written as a string or held as a JID. WhatsApp's own users (status
// broadcast, the server, the "0" account) stay.
func TestJIDsMapTheirUserAndKeepTheRest(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for _, test := range []struct {
		in   string
		kept bool
	}{
		{"status@broadcast", true}, {"s.whatsapp.net", true}, {"0@s.whatsapp.net", true},
		{"60123456789@s.whatsapp.net", false}, {"60123456789.0:12@s.whatsapp.net", false},
		{"123456789012345:3@lid", false}, {"120363025246125486@g.us", false},
		{"60123456789-1600000000@g.us", false}, {"120363144038483540@newsletter", false},
	} {
		jid, err := types.ParseJID(test.in)
		if err != nil {
			t.Fatal(err)
		}
		typed := scrubber.Scrub(jid).(types.JID)
		written := scrubber.str(test.in, field{path: "test", name: "remoteJID", index: -1})
		if parsed, err := types.ParseJID(written); err != nil || parsed != typed {
			t.Errorf("%s: as a JID %s, as a string %s", test.in, typed, written)
		}
		if typed.Server != jid.Server || typed.Device != jid.Device || typed.RawAgent != jid.RawAgent || len(typed.User) != len(jid.User) {
			t.Errorf("%s became %s: the structure changed", test.in, typed)
		}
		if (typed == jid) != test.kept {
			t.Errorf("%s became %s; kept should be %v", test.in, typed, test.kept)
		}
		for _, run := range strings.FieldsFunc(jid.User, func(r rune) bool { return !isASCIIDigit(r) }) {
			if len(run) >= minDigitRun && strings.Contains(typed.String(), run) {
				t.Errorf("%s: the number %s survived in %s", test.in, run, typed)
			}
		}
	}
}
