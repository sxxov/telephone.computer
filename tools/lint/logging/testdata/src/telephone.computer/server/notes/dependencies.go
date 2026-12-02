package notes

import (
	"log/slog"
	"net/http"

	"example.com/dep"

	"telephone.computer/shared/logging"
)

// Dependencies hands the logger to code that logs text of its own.
func Dependencies(logger *slog.Logger, srv *http.Server) {
	_ = slog.New(logger.Handler())
	logging.SetDefault(logger)
	_ = &http.Server{ErrorLog: slog.NewLogLogger(logging.WrapHTTPErrors(logger), slog.LevelError)}
	srv.ErrorLog = slog.NewLogLogger(logging.WrapHTTPErrors(logger), slog.LevelError)
	_ = slog.NewLogLogger(logger.Handler(), slog.LevelError) // want `slog.NewLogLogger turns the text it is given into messages`
	std := slog.NewLogLogger(logging.WrapHTTPErrors(logger), slog.LevelError)
	std.Printf("refused %s", srv.Addr) // want `uses \(\*log.Logger\).Printf`
	printed := std.Print               // want `uses \(\*log.Logger\).Print`
	_ = printed
	_ = dep.New(logger)                                          // want `hands the logger to example.com/dep.New`
	dep.Use(logger.Handler())                                    // want `hands the logger to example.com/dep.Use`
	_ = dep.Config{Logger: logger}                               // want `hands the logger to example.com/dep.Logger`
	_ = dep.Config{nil, logging.WrapHTTPErrors(logger), nil, ""} // want `hands the logger to example.com/dep.Handler`
	var cfg dep.Config
	cfg.Std = std // want `hands the logger to example.com/dep.Std`
	cfg.Name = "named"
	dep.Run(cfg)
}
