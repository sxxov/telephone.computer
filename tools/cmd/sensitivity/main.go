// Command sensitivity fails when a field of the server API, the core API, the route table or the server's own types
// that holds text does not declare how sensitive it is. It builds the repository's buf workspace into descriptors, and
// checks every field in the api/, core/, routes/ and server/ files that holds text, as tools/internal/privacy decides
// it (privacy.IsText): a string or bytes field, repeated or not; a map with a string or bytes key or value; and the
// well-known types that wrap or hold strings. An unset option, or its zero (SENSITIVITY_UNSPECIFIED), fails.
//
// It also fails any field of the server's own types (the -queued files) that is content or a secret, whatever its
// rules: those types are what control.db's queue and rows hold, such as a deferred row's payload, which never hold
// raw content (C21) or a credential.
//
// It also fails a field that is content or a secret (privacy.IsWithheld) whose protovalidate rules do more than bound
// its size. The server's interceptor runs every rule on every request, and a violation travels back to the client and
// into the error it returns: a rule that tests the value (a pattern, a prefix, a list, a CEL expression) can echo it,
// and its verdict says something about it, as a pattern's does of a credential. Size bounds name only the bound. For
// the same reason it fails a CEL or predefined rule that can read content or a secret held in another message: a
// message's rule whose fields hold such a message, however deep, or a rule on a message-typed field (itself, a repeated
// item or a map value) whose type holds one. A rules message holding fields this build cannot read fails closed, and so
// does such a map keyed by text whose values are messages, since a violation inside a value is named by its key.
//
// It also fails two shapes in the server API, whatever a field declares (ListShapes, over the -shapes files). A field
// that declares SENSITIVITY_CONTENT or SENSITIVITY_SECRET (or a level this build does not know) but holds no text, such
// as a number, a timestamp or a message of ours, whose own fields declare for themselves: the generator and the
// analyzers act on what a field declares, so a declaration that cannot be true is refused rather than trusted. And a
// field that holds a message from outside those files other than a Timestamp, which fails closed: Any, Struct, Value
// and ListValue hold values no declaration on the field can describe, the server API spells an optional scalar as
// proto3's optional field, never as a wrapper message, and any other type waits for a reason to admit it.
//
//	sensitivity [-dry-run] [-verbose] [-yes] [-prefix api/,core/,routes/,server/] [-shapes api/] [-queued server/]
package main

import (
	"flag"
	"fmt"
	"os"
	"strings"

	"telephone.computer/tools/internal/protoset"
)

func main() {
	dryRun := flag.Bool("dry-run", false, "print the buf command and the files checked, and run nothing")
	verbose := flag.Bool("verbose", false, "print every checked field and its sensitivity")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	prefix := flag.String("prefix", "api/,core/,routes/,server/",
		"check the schema files whose path starts with any of these")
	shapes := flag.String("shapes", "api/", "check the shapes of the schema files whose path starts with this: the "+
		"server API's, whose generated server package has no type for a shape Shapes refuses")
	queued := flag.String("queued", "server/", "refuse content and secrets in the checked schema files whose path "+
		"starts with this: the server's own types, which its queue and rows hold")
	flag.Parse()
	prefixes := strings.Split(*prefix, ",")
	if *dryRun {
		fmt.Printf("buf build -o - (from the repository root); check %s*.proto for the %s option\n",
			strings.Join(prefixes, "*.proto and "), option)
		return
	}
	set, err := protoset.Build(".")
	if err == nil {
		err = reportSchema(set, prefixes, *shapes, *queued, *verbose, os.Stdout)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "sensitivity:", err)
		os.Exit(1)
	}
}
