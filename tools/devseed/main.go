// Command devseed gives `mise run dev:server` what the dev client signs in to: a dev sign-in key of this checkout's
// own, and on the running server the dev user with a Space.
//
//	devseed key PATH        make the key at PATH unless it is there: dev:server's DEV_SIGN_IN_KEY
//	devseed seed URL PATH   sign the dev user in on the server at URL with the key at PATH, give them the Space Dev,
//	                        paid for at once as a dev server pays for a dev sign-in's, with Select All on, and sign out
//
// The key lives in server/.dev, which git ignores, readable by its owner alone; it lets whoever holds it sign in as
// anyone on that server, which listens on localhost. A second seed changes nothing: the Space's id is fixed, and Create
// is idempotent.
package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	var err error
	switch args := os.Args[1:]; {
	case len(args) == 2 && args[0] == "key":
		err = ensureKey(args[1])
	case len(args) == 3 && args[0] == "seed":
		var key []byte
		if key, err = os.ReadFile(args[2]); err == nil {
			err = seed(ctx, http.DefaultClient, args[1], key, os.Stdout)
		}
	default:
		err = errors.New("usage: devseed key PATH | devseed seed URL PATH")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "devseed:", err)
		stop()
		os.Exit(1)
	}
}
