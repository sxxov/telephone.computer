package logs

import sl "log/slog"

// A call is matched by the package it comes from, so renaming log/slog gets it no further.
func Renamed() {
	sl.Error("renamed") // want "forbidigo: .*never through slog's default"
}
