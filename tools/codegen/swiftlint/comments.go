package swiftlint

import "telephone.computer/tools/tickets/id"

// commentRules hold proposal 0029's rule 4 in Swift, the shapes a comment that says what instead of why takes: a
// ticket's id, a status note, and a value restated from the code under it. A bare citation of a locked decision
// (C12, RFC 9.2) or of the product's spec (CH-4) stays allowed.
var commentRules = []Rule{
	{
		ID:         "ticket_in_comment",
		Name:       "Ticket in comment",
		Regex:      id.Pattern,
		MatchKinds: ruleComments,
		Message: "A comment names no ticket: the ticket holds the work and the commit body its record; a locked " +
			"decision may be cited (proposal 0029)",
	},
	// A status goes stale the day it is met, and nothing then finds the comment. SwiftLint's own todo rule refuses
	// every TODO and FIXME.
	{
		ID:   "status_in_comment",
		Name: "Status in comment",
		Regex: `(?i)\bnot (?:built yet|yet built)\b|\b(?:the owner|we) (?:has|have) yet to\b|\bfor now\b` +
			`|\bwaits? for the owner\b`,
		MatchKinds: ruleComments,
		Message:    "A comment states no status, which goes stale: the ticket holds it (proposal 0029)",
	},
	// A number of two digits or more, or with a fraction, or a quoted string, that the line of code under the comment
	// holds too. A single digit is left out: prose counts with one ("3 or more") without restating a value.
	{
		ID:   "restated_value",
		Name: "Restated value",
		Regex: `(?<![\w.])(\d{2,}(?:\.\d+)?|\d\.\d+)(?!\w|\.\d)` + matchUnderFragment(`(?<![\w.])\1(?!\w|\.\d)`) +
			`|("[^"\n]{2,}+")` + matchUnderFragment(`\2`),
		MatchKinds: ruleComments,
		Message:    "A comment says why, never a value the code under it states (proposal 0029)",
	},
}
