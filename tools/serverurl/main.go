// Command serverurl fails unless each app build it is given talks to our server over https. It reads the server each
// product carries, whatever put it there: a built iOS app's Info.plist (its TelephoneServer) and an Android variant's
// generated BuildConfig.java (its SERVER_URL), which the app hands the core. The core trusts the URL it is given (RFC
// 8.3), and its net/http is outside both iOS's App Transport Security and Android's cleartext policy, so this check is
// what keeps a build's calls off plain http. Every build carries [env]'s TELEPHONE_SERVER as mise.toml in the working
// directory sets it, by itself and as written, which must be https; and mise env must render it the same, so neither a
// mise.local.toml, which git does not ignore, nor a MISE_ENV profile, nor a template points the builds elsewhere. -dev
// says the builds are a dev task's, which may carry this Mac's loopback instead, over http too. It prints, a line each,
// the server every product carries and why that is allowed or refused, and exits 1 when any is refused.
//
//	serverurl [-dev] [-verbose] [-dry-run] [-yes] product...
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"telephone.computer/tools/internal/mise"
)

// serverVariable is the [env] variable that names the server every app build talks to: staging-v3, as config, the
// repository's committed configuration, sets it alone.
const (
	serverVariable = "TELEPHONE_SERVER"
	config         = "mise.toml"
)

func main() {
	os.Exit(run(context.Background(), ".", nil, os.Args[1:], os.Stdout, os.Stderr))
}

// run is serverurl with args, in dir, its products' paths relative to it, and env added to mise's environment. It
// returns the exit code: 0 when every product passes, 1 when any is refused, and 2 when it cannot judge them.
func run(ctx context.Context, dir string, env, args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("serverurl", flag.ContinueOnError)
	flags.SetOutput(stderr)
	dev := flags.Bool("dev", false, "the products are a dev build's, which may talk to this Mac's loopback instead")
	verbose := flags.Bool("verbose", false, "print each command it runs to read a product")
	dryRun := flags.Bool("dry-run", false, "print what each product carries, and refuse nothing")
	flags.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	if flags.NArg() == 0 {
		_, _ = fmt.Fprintln(stderr, "serverurl: name the products to read: an app's built Info.plist or a variant's "+
			"BuildConfig.java")
		return 2
	}
	say := func(line string) {
		if *verbose {
			_, _ = fmt.Fprintln(stderr, "serverurl: $", line)
		}
	}
	say("mise config get -f " + config + " env." + serverVariable)
	ours, err := mise.Setting(ctx, dir, env, config, "env."+serverVariable)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "serverurl:", err)
		return 2
	}
	say("mise env --json")
	rendered, err := mise.Env(ctx, dir, env)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "serverurl:", err)
		return 2
	}
	refused := false
	if got := rendered[serverVariable]; got != ours {
		refused = true
		_, _ = fmt.Fprintf(stderr, "serverurl: mise env renders %s as %s, not as %s sets it, %s: a mise.local.toml, a "+
			"MISE_ENV profile or a template overrides it, and every build would carry that\n", serverVariable, got,
			config, ours)
	}
	for _, path := range flags.Args() {
		product := path
		if !filepath.IsAbs(product) {
			product = filepath.Join(dir, product)
		}
		v, err := judge(ctx, say, product, ours, *dev)
		if err != nil {
			_, _ = fmt.Fprintln(stderr, "serverurl:", err)
			return 2
		}
		if v.refusal != "" {
			refused = true
			_, _ = fmt.Fprintf(stderr, "serverurl: %s %s\n", path, v.refusal)
			continue
		}
		_, _ = fmt.Fprintf(stdout, "serverurl: %s carries %s %s: %s\n", path, v.key, v.server, v.allowed)
	}
	if refused && !*dryRun {
		return 1
	}
	return 0
}
