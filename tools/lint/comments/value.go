package comments

import (
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/tools/go/analysis"
)

var (
	// A number, its thousands set off by commas or not, and the unit a Go duration writes after one (30s, 1.5h).
	valueNumberPattern = regexp.MustCompile(`\d(?:[\d_]|,\d{3})*(?:\.\d+)?(?:ns|us|µs|ms|s|m|h)?`)
	valueQuotePattern  = regexp.MustCompile("\"([^\"\\n]{2,})\"|`([^`\\n]{2,})`")
	// The units a duration's value is restated in, besides a Go duration's own.
	valueDurationUnits = []time.Duration{time.Hour, time.Minute, time.Second, time.Millisecond, time.Microsecond}
)

// describeRestatedValue says which value of decl's code its comments restate: a number of two digits or more or with
// a fraction, a duration as Go writes one, or a quoted string, that a constant of its values holds. A single digit is
// left out, as prose counts with one ("3 tries") without restating a value.
func describeRestatedValue(pass *analysis.Pass, decl declaration) string {
	if len(decl.values) == 0 {
		return ""
	}
	numbers, strs := collectConstantValues(pass, decl.values)
	text := decl.doc + "\n" + decl.line
	for _, span := range valueNumberPattern.FindAllStringIndex(text, -1) {
		if !isValueWord(text, span[0], span[1]) {
			continue
		}
		if word := text[span[0]:span[1]]; matchesValueNumber(word, numbers) {
			return "the comment restates " + word + ", which the code says: say why it is that, or delete the comment"
		}
	}
	for _, match := range valueQuotePattern.FindAllStringSubmatch(text, -1) {
		if quoted := match[1] + match[2]; strs[quoted] {
			return "the comment restates " + match[0] + ", which the code says: say why it is that, or delete the comment"
		}
	}
	return ""
}

// isValueWord reports whether text[start:end] stands alone: no letter, digit, dot, dash or section sign glues it to
// the word before (C12, §9.2, 3-4), and no letter or digit, nor a dot and a digit, to the one after (1.2.3).
func isValueWord(text string, start, end int) bool {
	isGlued := func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' }
	before, _ := utf8.DecodeLastRuneInString(text[:start])
	after, size := utf8.DecodeRuneInString(text[end:])
	next, _ := utf8.DecodeRuneInString(text[min(end+size, len(text)):])
	return (start == 0 || !isGlued(before) && !strings.ContainsRune(".-§", before)) &&
		(end == len(text) || !isGlued(after) && (after != '.' || !unicode.IsDigit(next)))
}

// collectConstantValues returns the numbers and strings the constants among exprs, and every expression inside them,
// hold: a literal's value, a named constant's, and a duration's in each unit that measures it whole. A function
// literal's body is left out, as a function's comment may name what its body uses.
func collectConstantValues(pass *analysis.Pass, exprs []ast.Expr) ([]constant.Value, map[string]bool) {
	var numbers []constant.Value
	strs := map[string]bool{}
	for _, expr := range exprs {
		ast.Inspect(expr, func(node ast.Node) bool {
			if _, ok := node.(*ast.FuncLit); ok {
				return false
			}
			e, ok := node.(ast.Expr)
			if !ok {
				return true
			}
			tv, ok := pass.TypesInfo.Types[e]
			if !ok || tv.Value == nil {
				return true
			}
			switch tv.Value.Kind() {
			case constant.String:
				strs[constant.StringVal(tv.Value)] = true
			case constant.Int, constant.Float:
				numbers = append(numbers, tv.Value)
				numbers = append(numbers, convertDurationValue(tv)...)
			case constant.Bool, constant.Complex, constant.Unknown:
				// A comment writes neither in a shape a reader would take for the value.
			}
			return true
		})
	}
	return numbers, strs
}

// convertDurationValue returns a time.Duration's value in each unit that measures it whole: 90s is 90 seconds and
// 1.5 minutes is not.
func convertDurationValue(tv types.TypeAndValue) []constant.Value {
	named, ok := types.Unalias(tv.Type).(*types.Named)
	if !ok || named.Obj().Pkg() == nil || named.Obj().Pkg().Path() != "time" || named.Obj().Name() != "Duration" {
		return nil
	}
	ns, exact := constant.Int64Val(tv.Value)
	if !exact {
		return nil
	}
	var values []constant.Value
	for _, unit := range valueDurationUnits {
		if ns != 0 && ns%int64(unit) == 0 {
			values = append(values, constant.MakeInt64(ns/int64(unit)))
		}
	}
	return values
}

// matchesValueNumber reports whether word, a number or a Go duration as a comment writes it, is one of numbers. A
// number needs two digits or a fraction; a duration names its unit, so any one does.
func matchesValueNumber(word string, numbers []constant.Value) bool {
	digits := strings.NewReplacer("_", "", ",", "").Replace(word)
	if strings.IndexFunc(digits, unicode.IsLetter) > 0 {
		d, err := time.ParseDuration(digits)
		return err == nil && matchesValueNumberExactly(constant.MakeInt64(int64(d)), numbers)
	}
	if len(digits) < 2 {
		return false
	}
	kind := token.INT
	if strings.Contains(digits, ".") {
		kind = token.FLOAT
	}
	return matchesValueNumberExactly(constant.MakeFromLiteral(digits, kind, 0), numbers)
}

// matchesValueNumberExactly reports whether value equals one of numbers.
func matchesValueNumberExactly(value constant.Value, numbers []constant.Value) bool {
	if value.Kind() == constant.Unknown {
		return false
	}
	for _, n := range numbers {
		if constant.Compare(constant.ToFloat(value), token.EQL, constant.ToFloat(n)) {
			return true
		}
	}
	return false
}
