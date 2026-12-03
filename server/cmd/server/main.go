// Command server is the one server binary (RFC §7.1), which runs as two processes: the monitor Fly starts, and the
// server, its child. Each hardens its process (server/harden), leaving stderr to the logger and dropping root on Fly
// before anything touches the data directory, and reports each line it logs at Error to Sentry (server/sentry) when
// SENTRY_DSN is set. The monitor then starts the server, passes it Fly's stop signals, and reports its crash, if it
// crashes, as one Error line of its frames, then ends as the server ended (monitor.go). The server restores the data
// directory from its replica if the volume is new, opens it, re-applying the deletion log and migrating every file,
// then serves the API and runs the deferred ticker, the replica and the alerts (server/alert) until SIGTERM or SIGINT,
// when it drains in-flight calls and closes control.db. A change the replica has not copied yet is copied by the next
// boot on the same volume.
package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime/debug"
	"slices"
	"syscall"

	"telephone.computer/server"
	"telephone.computer/server/config"
	"telephone.computer/server/harden"
	"telephone.computer/server/sentry"
	"telephone.computer/shared/direct"
	"telephone.computer/shared/logging"
)

// stopSignals stop the server, which drains first: Fly's SIGTERM, and SIGINT from a terminal. The monitor passes each
// on to the server, since Fly signals its own process alone.
var stopSignals = []os.Signal{syscall.SIGTERM, os.Interrupt}

// reportsTimeout bounds how long the last error reports may take to send once the server has stopped: half of what
// server.DrainTimeout leaves of server.KillTimeout.
const reportsTimeout = (server.KillTimeout - server.DrainTimeout) / 2

func main() { os.Exit(start(os.Args[1:], os.Getenv, nil)) }

// start runs the binary as args say, with its configuration from getenv, and returns its exit code. Without args, as
// Fly starts it, it is the monitor: once hardened, so never as root, it runs the server and reports its crash
// (monitorServer), for as long as sentry.Timeout lets the report take. With the one argument serving, it is the server:
// it keeps its crash output for the monitor (keepCrashes), then runs, telling ready, unless nil, its address once it is
// listening. Either refuses to boot when its error reports cannot start (sentry.New), as from a build without
// -trimpath.
func start(args []string, getenv func(string) string, ready func(net.Addr)) int {
	logs, filter, err := harden.RedirectOutput() // only the logger writes to stderr
	if err != nil {
		logging.New(os.Stderr).Error("server stopped", logging.Attr.LogErr(err))
		return 1
	}
	logger := logging.New(logs)
	go filter(logger)
	logging.SetDefault(logger) // a dependency's log or slog line keeps its level, never its text
	asServer := slices.Equal(args, []string{serving})
	if asServer {
		err = keepCrashes(os.NewFile(crashFD, "crash"))
	}
	var cfg config.Config
	if err == nil {
		cfg, err = config.Load(getenv)
	}
	if err == nil {
		err = harden.Apply(cfg.DataDir)
	}
	var reports *sentry.Client
	if err == nil {
		reports, err = sentry.New(cfg.Reports, &http.Client{Transport: direct.NewTransport()}, logger)
	}
	code, sending := 0, reportsTimeout
	if err == nil {
		if !reports.IsOn() && asServer {
			logger.Warn("error reports are off: SENTRY_DSN is not set")
		}
		logger = logging.MakeReporting(logs, reports)
		logging.SetDefault(logger)
		if asServer {
			ctx, stop := signal.NotifyContext(context.Background(), stopSignals...)
			err = server.Run(ctx, cfg, logger, ready)
			stop()
		} else {
			code, err = monitorServer(context.Background(), []string{serving}, logs, logger)
			sending = sentry.Timeout // the machine restarts once the monitor ends, so a crash's report has a request's time
		}
	}
	if err != nil {
		logger.Error("server stopped", logging.Attr.LogErr(err))
		code = max(code, 1)
	}
	if reports != nil {
		ctx, cancel := context.WithTimeout(context.Background(), sending)
		if closeErr := reports.Close(ctx); closeErr != nil {
			logger.Warn("error reports not all sent", logging.Attr.LogErr(closeErr))
		}
		cancel()
	}
	return code
}

// serving is the one argument the monitor starts the server with. Fly starts the binary without it, as the monitor.
const serving = "serve"

// crashFD is the descriptor the server's crash pipe is on: the first after standard error, where ExtraFiles puts it.
const crashFD = 3

// keepCrashes has the runtime print a crash to f, the crash pipe, as well as to standard error, which
// harden.RedirectOutput drops. The pipe stays blocking (SetCrashOutput makes it so, through f.Fd()): the runtime writes
// a frame's name, each argument word and a value's every indent apart, and a pipe that dropped the writes it had no
// room for could leave an argument list as a frame, or a value's line unindented. A full pipe waits instead for the
// monitor, which reads it to its end and does nothing else; were the monitor gone, the write would fail at once, the
// pipe having no reader. Each line of a value the runtime prints is indented, so none can forge the header of a
// goroutine whose frames logging.Crash keeps.
func keepCrashes(f *os.File) error {
	return errors.Join(debug.SetCrashOutput(f, debug.CrashOptions{}), f.Close())
}
