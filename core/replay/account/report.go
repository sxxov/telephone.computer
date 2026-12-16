package account

import (
	"log/slog"
	"slices"
	"sync"

	"telephone.computer/core/replay/player"
	"telephone.computer/shared/logging"
)

// ReportToLog is the replay build's reporter: an error goes to log, the core's, as one constant line with the frames that
// reported it, functions and lines alone, so it quotes nothing a case or a person gave. The work to do once the
// account is done waits for the close it returns, which a test calls; the app never does, as the process ends with it.
func ReportToLog(log *slog.Logger) (player.Reporter, func()) {
	var mu sync.Mutex
	var cleanups []func()
	reporter := player.Reporter{
		ReportError: func(string, ...any) {
			log.Error("the replay account could not serve its case", logging.Attr.LogStack())
		},
		RegisterCleanup: func(cleanup func()) {
			mu.Lock()
			defer mu.Unlock()
			cleanups = append(cleanups, cleanup)
		},
	}
	return reporter, func() {
		mu.Lock()
		registered := slices.Clone(cleanups)
		cleanups = nil
		mu.Unlock()
		for _, cleanup := range slices.Backward(registered) {
			cleanup()
		}
	}
}
