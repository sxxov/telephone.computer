// Package id holds the shape of a ticket's id, which the ticket tool reads in a needs line and the lint rules refuse
// in a comment, so the two read one pattern.
package id

// Pattern matches a ticket's id (V<sprint>-<n>) or an owner step's (O-<n>) among other words. It reads the same in
// Go's regexp and in the ICU regexes of SwiftLint's rules.
const Pattern = `\b(V(\d+)-(\d+)|O-(\d+))\b`
