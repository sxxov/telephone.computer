package replay

import (
	"sync"
	"unicode"
)

// The rune alphabet. Text keeps only an allowlist of runes (keptRune); a
// letter, mark or digit becomes a rune of its own script and category; an
// emoji becomes fillerEmoji; every other rune becomes its category's
// placeholder. The review checks a scrubbed value against the same alphabet.

// keptRune is a rune text and masks keep as it is: spaces and punctuation of
// any script, ASCII symbols (WhatsApp's formatting markers ~ and ` among
// them), line breaks and tabs, and the joiner and variation selectors emoji
// are built with. None of them spells anything.
func keptRune(r rune) bool {
	switch {
	case r == '\n' || r == '\t' || r == '\r' || r == zeroWidthJoiner || isVariationSelector(r):
		return true
	case r < 0x80:
		return r >= 0x20 && r < 0x7F && !isASCIIDigit(r) && !isASCIILetter(r)
	}
	return unicode.In(r, unicode.Z, unicode.P)
}

// placeholder stands in for any other rune, one per category, so neither
// symbols that spell (circled letters, braille, enclosed letters) nor
// invisible format characters (tags, direction marks) carry anything.
func placeholder(r rune) rune {
	for _, category := range placeholderCategories {
		if unicode.Is(category.table, r) {
			return category.placeholder
		}
	}
	return otherPlaceholder
}

// placeholderCategories are the categories placeholder keeps apart, each with
// its stand-in: math, currency, modifier and other symbols, then format
// characters (a word joiner, which shows nothing either).
var placeholderCategories = []struct {
	table       *unicode.RangeTable
	placeholder rune
}{
	{unicode.Sm, '+'}, {unicode.Sc, '$'}, {unicode.Sk, '^'}, {unicode.So, '□'}, {unicode.Cf, '\u2060'},
}

// otherPlaceholder stands in for a rune of any other category.
const otherPlaceholder = '\uFFFD'

// placeholders are the runes placeholder writes.
var placeholders = func() map[rune]bool {
	written := map[rune]bool{otherPlaceholder: true}
	for _, category := range placeholderCategories {
		written[category.placeholder] = true
	}
	return written
}()

// filler is the stand-in for one rune of text.
func filler(r rune) rune {
	switch {
	case keptRune(r):
		return r
	case isEmoji(r):
		return fillerEmoji
	case isLetterMarkNumber(r):
		return representative(r)
	}
	return placeholder(r)
}

// inTextAlphabet reports a rune text can write.
func inTextAlphabet(r rune) bool {
	return keptRune(r) || isASCIIDigit(r) || r == fillerEmoji || placeholders[r] ||
		(isLetterMarkNumber(r) && !isEmoji(r) && representative(r) == r)
}

// inMaskAlphabet reports a rune mask can write: any letter, mark or digit
// (masks draw on the whole script), and what text can.
func inMaskAlphabet(r rune) bool {
	return keptRune(r) || r == fillerEmoji || placeholders[r] || (isLetterMarkNumber(r) && !isEmoji(r))
}

// isEmoji covers the emoji blocks, regional indicators and skin tones
// included: in text each becomes fillerEmoji.
func isEmoji(r rune) bool {
	return (r >= 0x1F000 && r <= 0x1FAFF) || (r >= 0x2600 && r <= 0x27BF) || (r >= 0x2B00 && r <= 0x2BFF)
}

func isVariationSelector(r rune) bool {
	return (r >= 0xFE00 && r <= 0xFE0F) || (r >= 0xE0100 && r <= 0xE01EF)
}

func isLetterMarkNumber(r rune) bool {
	return unicode.In(r, unicode.L, unicode.M, unicode.N)
}

// letterCategories are the categories filler and masks keep apart, so case
// and the difference between letters, marks and digits survive.
var letterCategories = []struct {
	name  string
	table *unicode.RangeTable
}{
	{"Lu", unicode.Lu}, {"Ll", unicode.Ll}, {"Lt", unicode.Lt}, {"Lm", unicode.Lm}, {"Lo", unicode.Lo},
	{"Mn", unicode.Mn}, {"Mc", unicode.Mc}, {"Me", unicode.Me}, {"Nd", unicode.Nd}, {"Nl", unicode.Nl}, {"No", unicode.No},
}

// maxRuneSet bounds a script and category's runes kept for masks: enough
// that two names rarely collide, few enough to hold for Han.
const maxRuneSet = 4096

type scriptCategory struct{ script, category string }

var runeSets sync.Map // scriptCategory → []rune

// representative is the first rune of r's script in r's category: 'a' for a
// Latin lower-case letter, '0' for an ASCII digit.
func representative(r rune) rune {
	return sameScriptAndCategory(r)[0]
}

// sameScriptAndCategory lists runes of r's script in r's category, in code
// point order, up to maxRuneSet; it is never empty.
func sameScriptAndCategory(r rune) []rune {
	script, scriptName := scriptOf(r)
	category, categoryName := categoryOf(r)
	key := scriptCategory{scriptName, categoryName}
	if found, ok := runeSets.Load(key); ok {
		return found.([]rune)
	}
	var set []rune
	if script != nil && category != nil {
		set = collect(script, category)
	}
	if len(set) == 0 {
		set = []rune{'x'}
	}
	runeSets.Store(key, set)
	return set
}

func collect(script, category *unicode.RangeTable) []rune {
	var set []rune
	for _, span := range script.R16 {
		for c := rune(span.Lo); c <= rune(span.Hi) && len(set) < maxRuneSet; c += rune(span.Stride) {
			if unicode.Is(category, c) {
				set = append(set, c)
			}
		}
	}
	for _, span := range script.R32 {
		for c := rune(span.Lo); c <= rune(span.Hi) && len(set) < maxRuneSet; c += rune(span.Stride) {
			if unicode.Is(category, c) {
				set = append(set, c)
			}
		}
	}
	return set
}

func scriptOf(r rune) (*unicode.RangeTable, string) {
	for name, table := range unicode.Scripts {
		if unicode.Is(table, r) {
			return table, name
		}
	}
	return nil, ""
}

func categoryOf(r rune) (*unicode.RangeTable, string) {
	for _, category := range letterCategories {
		if unicode.Is(category.table, r) {
			return category.table, category.name
		}
	}
	return nil, ""
}

func isASCIIDigit(r rune) bool  { return r >= '0' && r <= '9' }
func isASCIILetter(r rune) bool { return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') }
func isHexRune(r rune) bool {
	return isASCIIDigit(r) || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')
}
