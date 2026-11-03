// Package shared holds what the core and the server both compute, once, in Go: the types generated from schema/
// (under gen/, with Connect for the server API), digest (the one identity hash), chatkey (chat keys and canonical chat
// ids), window (window keys and window bounds), searchtext (the text-search tokenization) and sensitive (raw content
// that never prints). A limit both sides apply lives, with its rationale, in the package that owns its subject. No
// other implementation of these exists, in any language.
package shared
