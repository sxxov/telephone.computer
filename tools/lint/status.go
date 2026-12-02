package lint

// StatusPattern matches the phrases that note where work stands, which a comment never holds (proposal 0029, rule 4):
// a status goes stale the day it is met, and nothing then finds the comment, so the ticket holds it. The Go rule and
// the Swift one read it alike, so it keeps to what Go's regexp and SwiftLint's ICU regexes share. Bare "waits for" is
// left out, as it says what code does far more often than where work stands.
const StatusPattern = `(?i)\bnot (?:built yet|yet built)\b|\b(?:the owner|we) (?:has|have) yet to\b|\bfor now\b` +
	`|\bwaits? (?:for|on) (?:the owner|a ruling|proposal)\b`
