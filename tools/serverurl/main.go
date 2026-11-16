// Command serverurl fails unless each app build it is given talks to our server over https. It reads the server each
// product carries, whatever put it there: a built iOS app's Info.plist (its TelephoneServer) and an Android variant's
// generated BuildConfig.java (its SERVER_URL), which the app hands the core. The core trusts the URL it is given (RFC
// 8.3), and its net/http is outside both iOS's App Transport Security and Android's cleartext policy, so this check is
// what keeps a build's calls off plain http. Every build carries [env]'s TELEPHONE_SERVER, as mise env renders it in
// the working directory, which must be https; -dev says the builds are a dev task's, which may carry this Mac's
// loopback instead, over http too. It prints, a line each, the server every product carries and why that is allowed or
// refused, and exits 1 when any is refused.
//
//	serverurl [-dev] [-verbose] [-dry-run] [-yes] product...
package main

import (
	"context"
	"flag"
	"fmt"
	"os"

	"telephone.computer/tools/internal/mise"
)

// serverVariable is the [env] variable that names the server every app build talks to: staging-v3.
const serverVariable = "TELEPHONE_SERVER"

func main() {
	dev := flag.Bool("dev", false, "the products are a dev build's, which may talk to this Mac's loopback instead")
	verbose := flag.Bool("verbose", false, "print each command it runs to read a product")
	dryRun := flag.Bool("dry-run", false, "print what each product carries, and refuse nothing")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	if flag.NArg() == 0 {
		fmt.Fprintln(os.Stderr, "serverurl: name the products to read: an app's built Info.plist or a variant's "+
			"BuildConfig.java")
		os.Exit(2)
	}
	say := func(line string) {
		if *verbose {
			fmt.Fprintln(os.Stderr, "serverurl: $", line)
		}
	}
	ctx := context.Background()
	say("mise env --json")
	env, err := mise.Env(ctx, ".", nil)
	if err != nil {
		fmt.Fprintln(os.Stderr, "serverurl:", err)
		os.Exit(2)
	}
	refused := false
	for _, path := range flag.Args() {
		v, err := judge(ctx, say, path, env[serverVariable], *dev)
		if err != nil {
			fmt.Fprintln(os.Stderr, "serverurl:", err)
			os.Exit(2)
		}
		if v.refusal != "" {
			refused = true
			fmt.Fprintf(os.Stderr, "serverurl: %s %s\n", path, v.refusal)
			continue
		}
		fmt.Printf("serverurl: %s carries %s %s: %s\n", path, v.key, v.server, v.allowed)
	}
	if refused && !*dryRun {
		os.Exit(1)
	}
}
