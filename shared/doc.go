// Package shared holds what the core and the server both compute, once, in Go: the types generated from schema/ for
// the server API, the route table and the privacy options (under gen/, with Connect for the server API; the core API's
// types are the core's own, in core/api/gen), digest (the one identity hash), chatkey (chat keys and canonical chat
// ids), window (window keys and window bounds), searchtext (the text-search tokenization), sqltx (a unit of work in one
// SQLite transaction), sensitive (raw content that never prints), logging (the one logger, whose lines keep only the
// attributes it allows), traceback (a goroutine traceback's frames, all a log, an error report or a crash output keeps
// of one), backoff (the capped doubling of the wait between attempts at failing work) and procedure (what the schema
// says of the API's procedures, such as which need no session). A limit both sides apply lives, with its rationale, in
// the package that owns its subject. No other implementation of these exists, in any language. The test harness lives
// here too, for every module's tests (tools/internal/scope's Harness lists it), with samples of its use in
// testsamples. direct, the HTTP transport with no proxy that the server's clients and httpstub's recorder both take,
// lives here for both.
package shared
