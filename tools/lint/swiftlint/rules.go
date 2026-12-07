package swiftlint

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// Rule is one custom rule, as SwiftLint's custom_rules take it. Every rule is an error.
type Rule struct {
	ID   string
	Name string
	// Included and Excluded are regexes of the paths the rule lints and skips; none included is every path.
	Included, Excluded []string
	Regex              string
	// MatchKinds are the only syntax kinds a match may lie in; ExcludedMatchKinds the kinds it may not.
	MatchKinds, ExcludedMatchKinds []string
	Message                        string
}

// ruleComments are a comment's syntax kinds, the only ones a rule of comments reads.
var ruleComments = []string{"comment", "doccomment", "comment.mark", "comment.url", "doccomment.field"}

// ruleProse is what a rule of code skips, a comment or a string, so either may name what the rule bans.
var ruleProse = append(slices.Clone(ruleComments), "string")

// printsMessage is the message of the rules that keep the app from printing or logging.
const printsMessage = "The app prints and logs nothing, so no secret or raw content reaches the device's log (C21)"

// ListRules returns the custom rules, in the order the configuration lists them: those that read no list, then the
// name rules, built from tools/lint's lexicon, then the comment rules.
func ListRules() ([]Rule, error) {
	lexicon, err := lint.ParseLexicon(lint.LexiconText)
	if err != nil {
		return nil, err
	}
	names, err := buildNameRules(lexicon, scope.Lint.Analyzers["verbs"].Keep)
	if err != nil {
		return nil, err
	}
	rules := slices.Concat(fixedRules, names, commentRules)
	ids := make([]string, len(rules))
	for i := range rules {
		ids[i] = rules[i].ID
		if err := placeRule(&rules[i], scope.Lint.Swiftlint[rules[i].ID]); err != nil {
			return nil, fmt.Errorf("lint.yml: swiftlint.%s: %w", rules[i].ID, err)
		}
	}
	return rules, scope.Lint.CheckRules("swiftlint", ids)
}

// swiftRoot is the folder SwiftLint lints from, ios/, which holds its configuration: a Swift rule's paths lie under
// it, and its regexes find the rest of each path, as the fixtures in tools/lint/swiftlint/testdata stand for ios/.
const swiftRoot = "ios/"

// placeRule sets r's Included and Excluded from lint.yml's rule: its paths, and its exclude entries' paths.
func placeRule(r *Rule, declared scope.Rule) error {
	var errs []error
	convert := func(g scope.Glob) string {
		rest, ok := strings.CutPrefix(string(g), swiftRoot)
		if !ok {
			errs = append(errs, fmt.Errorf("%s is not under %s, which SwiftLint lints", g, swiftRoot))
		}
		return scope.Glob(rest).ConvertToRegex()
	}
	for _, g := range declared.Paths {
		r.Included = append(r.Included, convert(g))
	}
	for _, x := range declared.Exclude {
		switch {
		case x.Path != "" && len(x.PathExcept) == 0 && x.Text.Regexp == nil && x.Source == "":
			r.Excluded = append(r.Excluded, convert(x.Path))
		case x.Source != "" && x.Path == "" && len(x.PathExcept) == 0 && x.Text.Regexp == nil:
		default:
			errs = append(errs, errors.New("a Swift rule's exclude entry gives a path or a source alone"))
		}
	}
	return errors.Join(errs...)
}

// fixedRules are the rules that read no list.
var fixedRules = []Rule{
	// A feature module draws with DesignSystem. Each of the first rules bans a literal, or a style the system gives,
	// where a token belongs; 0 is no value, so it stays allowed.
	//
	// A colour or font a feature makes or names by its type, so .clear rather than Color.clear.
	{
		ID:                 "colour_or_font_type",
		Name:               "Colour or font type",
		Regex:              `\b(Color|UIColor|CGColor|Font|UIFont)\b`,
		ExcludedMatchKinds: ruleProse,
		Message:            "A feature module names no Color or Font type; DesignSystem gives its colours and fonts (RFC 6.5)",
	},
	// A colour with no type named: a hue as an implicit member, a colour literal, a system hue, or black or white where
	// a colour goes (.black alone is also a font weight).
	{
		ID:   "literal_colour",
		Name: "Literal colour",
		Regex: `((?<![\w\])}])\.(red|orange|yellow|green|mint|teal|cyan|blue|indigo|purple|pink|brown|gray|grey)\b` +
			`|#colorLiteral\b` +
			`|\.system(Red|Orange|Yellow|Green|Mint|Teal|Cyan|Blue|Indigo|Purple|Pink|Brown|Gray[2-6]?)\b` +
			`|\b(foregroundStyle|foregroundColor|background|backgroundStyle|tint|fill|stroke|strokeBorder|border|overlay` +
			`|shadow\(\s*color:)\s*\(?\s*\.(black|white)\b)`,
		ExcludedMatchKinds: ruleProse,
		Message:            "A feature module takes its colours from DesignSystem (RFC 6.5)",
	},
	{
		ID:                 "literal_font",
		Name:               "Literal font",
		Regex:              `(\bsystem(Font)?\s*\(\s*(size|ofSize):|\.custom\s*\((?=\s*"))`,
		ExcludedMatchKinds: ruleProse,
		Message:            "A feature module takes its fonts from DesignSystem (RFC 6.5)",
	},
	// The system's semantic colours are banned as the literals are: a system style cannot be remapped onto the grey
	// ladder (schema/design/tokens.yaml), so a feature that drew one would skip the tokens. Banned: SwiftUI's levels,
	// accent, page, foreground, tint, separator and materials, and UIKit's label, background and fill colours, as
	// implicit members (.background and .tint as modifiers stay allowed); a fill's levels (.fill alone is also a
	// content mode); and the styles' types by name.
	{
		ID:   "semantic_colour",
		Name: "Semantic colour",
		Regex: `(` + implicitMemberFragment + `(primary|secondary|tertiary|quaternary|quinary|accentColor|separator` +
			`|opaqueSeparator|windowBackground|background|foreground|tint|tintColor|bar` +
			`|(ultraThin|thin|regular|thick|ultraThick)Material|label|(secondary|tertiary|quaternary)Label` +
			`|placeholderText|darkText|lightText|system(Grouped)?Background|(secondary|tertiary)System(Grouped)?Background` +
			`|systemFill|(secondary|tertiary|quaternary)SystemFill)\b(?!\s*[({])` +
			`|` + implicitMemberFragment + `fill\.(primary|secondary|tertiary|quaternary|quinary)\b` +
			`|\b(HierarchicalShapeStyle|BackgroundStyle|ForegroundStyle|TintShapeStyle|SeparatorShapeStyle|FillShapeStyle` +
			`|Material)\b)`,
		ExcludedMatchKinds: ruleProse,
		Message:            "A feature module draws no semantic system colour; DesignSystem's tokens give its colours (RFC 6.5)",
	},
	// The system's text styles, weights, designs and widths, for the same reason: a role's token holds its style, and
	// its strong token the weight. UIKit's preferredFont counts only as an implicit member; UIFont's is the type
	// rule's.
	{
		ID:   "semantic_font",
		Name: "Semantic font",
		Regex: `(\bfont\s*\([^)\n]*?` + implicitMemberFragment +
			`(largeTitle|extraLargeTitle2?|title[23]?|headline|subheadline|body|callout|footnote|caption2?)\b` +
			`|\.(fontWeight|fontDesign|fontWidth|bold|monospaced)\s*\(` +
			`|` + implicitMemberFragment + `preferredFont\s*\()`,
		ExcludedMatchKinds: ruleProse,
		Message:            "A feature module sets no system text style or weight; DesignSystem's type roles give its fonts (RFC 6.5)",
	},
	// Every number token: spacing, sizes, radii, opacity, durations and the rest are DesignSystem's.
	{
		ID:         "literal_number",
		Name:       "Literal number",
		Regex:      `\b(?!0+(?:\.0+)?\b)(?:0x[0-9A-Fa-f_]+|\d[\d_]*(?:\.\d[\d_]*)?)\b`,
		MatchKinds: []string{"number"},
		Message:    "A feature module takes its numbers from DesignSystem (RFC 6.5)",
	},
	{
		ID:   "platform_check",
		Name: "Platform check",
		Regex: `(#(if|elseif)\b[^\n]*\b(os|targetEnvironment|arch|canImport)\s*\(|#(available|unavailable)\s*\(` +
			`|\b(UIDevice|isiOSAppOnMac|isMacCatalystApp)\b)`,
		ExcludedMatchKinds: ruleProse,
		Message:            "A feature module checks no platform; DesignSystem absorbs the difference (RFC 6.5)",
	},

	// A feature reads and commands the core through CoreClient's CoreAPI, so a screen never starts machinery. The app's
	// build puts every module in one products folder, so the package manifest alone does not keep the bound core out.
	{
		ID:                 "bound_core_import",
		Name:               "Bound core import",
		Regex:              buildImportFragment("CoreBinding", "Core"),
		ExcludedMatchKinds: ruleProse,
		Message:            "A feature module reaches the core through CoreClient's CoreAPI, never the bound core (RFC 5.6)",
	},

	// Anywhere in the app, nothing prints or logs: a secret or a message's text could reach the device's log or a crash
	// report, and the app has no logger that keeps them out. Banned: print, debugPrint, and dump without a stream of
	// its own (it writes to standard output; its stream is its second argument, labelled to:, read only where its first
	// argument holds no raw string and no string inside an interpolation), called or passed as a value as
	// buildFreeFunctionFragment reads it; NSLog and NSLogv, called or passed as a value, in backticks or not, though
	// one declared and an argument label are not, after any dot too, UIKit.NSLog among them, since no value has a
	// method of those names; importing os or OSLog, whole or one symbol; and, wherever they are written, os's logging
	// names (Logger, OSLog, OSLogStore, OSSignposter, os_log, os_signpost) and MetricKit's mxSignpost. os and OSLog are
	// not the only imports that bring those names into scope: Accelerate and MetricKit alone do too. Standard output
	// and error, and syslog, are banned too, by the names Foundation brings: the streams and their descriptors,
	// FileHandle's two, a descriptor 1 or 2 written as a number to write, writev, pwrite, pwritev, dup, dup2 or fcntl,
	// a fileDescriptor: or toFileDescriptor: label given anything but a number of 3 or more, alone, swift-system's
	// FileDescriptor, C's writers to them, vsyslog and Core Foundation's CFShow; standard_stream_path bans their paths.
	// A stream of dump's own that writes to standard error is found where it writes.
	{
		ID:   "print_or_log",
		Name: "Print or log",
		Regex: buildFreeFunctionFragment("print", "debugPrint") + notLabelFragment +
			`|` + buildFreeFunctionFragment("dump") + notLabelFragment + `(?!\s*\(` + argumentFragment + `,\s*to\s*:)` +
			`|` + buildFreeFunctionFragment("write", "writev", "pwrite", "pwritev", "dup", "dup2", "fcntl") + `\s*\(\s*[12]\s*[,)]` +
			`|(?<![\w` + tickFragment + `]|func\s)` + tickFragment + `?NSLogv?` + tickFragment + `?` + notLabelFragment +
			`|` + buildImportFragment("os", "OSLog") +
			`|\b(?:Logger|OSLog|OSLogStore|OSSignposter|os_log|os_signpost|mxSignpost|standardError|standardOutput|stderr` +
			`|stdout|__stderrp|__stdoutp|STDERR_FILENO|STDOUT_FILENO|fdopen|putchar|puts|perror|psignal|herror|vprintf` +
			`|vdprintf|vwarn|vwarnc|vwarnx|verr|verrc|verrx|vsyslog|CFShow|CFShowStr|FileDescriptor)\b` +
			`|\b(?:toF|f)ileDescriptor\s*:(?!\s*(?:[3-9]|[1-9][0-9]+)\s*[,)])`,
		ExcludedMatchKinds: ruleProse,
		Message:            printsMessage,
	},

	// Anywhere in the app, no string holds the path of standard output or error, /dev/stderr or /dev/fd/2: fopen, open,
	// FileHandle(forWritingAtPath:) and write(toFile:) write there by it. Found however the path's folders are spelled,
	// /dev//stderr or /dev/fd/./2, from / or from the working directory, which is / for an app, as dev/stderr is, and
	// by number under /proc's fd folders too. A path built from parts or held in a value is left to review.
	{
		ID:         "standard_stream_path",
		Name:       "Standard stream path",
		Regex:      `\bdev/(?:[^"\n]*/)?std(?:out|err)\b|/fd/+(?:\./+)*[12](?![0-9])`,
		MatchKinds: []string{"string"},
		Message:    printsMessage,
	},

	// Anywhere in the app, a string spells a printable character as itself, never as an escape (\u{65} for e, or
	// \#u{65} in a raw string), so standard_stream_path and the rest read the text a string holds. No string of the
	// app's needs one.
	{
		ID:         "ascii_escape",
		Name:       "ASCII escape",
		Regex:      `\\#*u\{0*[2-7][0-9A-Fa-f]\}`,
		MatchKinds: []string{"string"},
		Message:    "A string spells a printable character as itself, so the rules read the text it holds (C21)",
	},

	// Anywhere in the app, a crash's message is fixed text: a secret or a message's text in it would reach a crash
	// report and standard error. fatalError, preconditionFailure and assertionFailure take no message or a one-line
	// string literal with no interpolation, and precondition and assert take one after their condition; called or
	// passed as a value as buildFreeFunctionFragment reads it. A call the rule cannot read as that is reported: a
	// message that interpolates, is a value or is built, and a condition argument cannot read. NSException is banned by
	// name: its reason reaches the crash report. So is uniqueKeysWithValues: Dictionary's trap on a duplicate key
	// quotes the key.
	{
		ID:   "crash_message",
		Name: "Crash message",
		Regex: buildFreeFunctionFragment("fatalError", "preconditionFailure", "assertionFailure") + notLabelFragment +
			`(?!\s*\(\s*(?:\)|` + fixedMessageFragment + `))` +
			`|` + buildFreeFunctionFragment("precondition", "assert") + notLabelFragment +
			`(?!\s*\(` + argumentFragment + `(?:\)|,\s*` + fixedMessageFragment + `))` +
			`|\bNSException\b|\buniqueKeysWithValues\b`,
		ExcludedMatchKinds: ruleProse,
		Message:            "A crash's message is fixed text, so no secret or raw content reaches a crash report (C21)",
	},

	// Lottie parses a contact's animation, so one wrapper in the design system's sticker cell is the only importer: the
	// library's loaders then stay in the one place that keeps T5's rules for them. Whole or one symbol, any attribute.
	{
		ID:                 "lottie_import",
		Name:               "Lottie import",
		Regex:              buildImportFragment("Lottie"),
		ExcludedMatchKinds: ruleProse,
		Message:            "Only StickerAnimation imports Lottie, so a contact's animation is parsed in one place (T5)",
	},

	// Motion is DesignSystem's Motion folder's: one content switch animates what changes (RFC 6.4), so neither a
	// feature module nor the rest of DesignSystem animates on its own, and the benchmark measures the app under the
	// app's own motion. The timeline benchmark's SwiftUI list is the control it measures against, animated as SwiftUI's
	// own list is, so it is exempt by name; the exemption goes with the control.
	{
		ID:   "ad_hoc_animation",
		Name: "Ad-hoc animation",
		Regex: `\b(withAnimation|withTransaction|PhaseAnimator|KeyframeAnimator|UIViewPropertyAnimator|CABasicAnimation` +
			`|CASpringAnimation|CAKeyframeAnimation|CATransition|CAAnimationGroup)\b|\bUIView\.(animate|animateKeyframes)\b` +
			`|\.(animation|transition|transaction|phaseAnimator|keyframeAnimator)\b`,
		ExcludedMatchKinds: ruleProse,
		Message:            "Motion comes from DesignSystem's Motion (ContentSwitch, ScrollGlide), never its own animation (RFC 6.4)",
	},
}
