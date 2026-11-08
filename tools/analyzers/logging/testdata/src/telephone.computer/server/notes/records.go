package notes

import (
	"context"
	"log/slog"
	"time"
)

// Records makes records by hand and hands them to a handler, around the logger's methods.
func Records(ctx context.Context, h slog.Handler, r slog.Record, id string) {
	_ = h.Handle(ctx, slog.NewRecord(time.Now(), slog.LevelInfo, "constant", 0))
	_ = slog.NewRecord(time.Now(), slog.LevelInfo, id, 0) // want `a record's message is a constant`
	_ = slog.NewRecord(r.Time, r.Level, r.Message, r.PC)  // want `a record's message is a constant`
	_ = slog.Record{Message: id}                          // want `a record's message is a constant`
	_ = slog.Record{Message: "constant"}
	r.Message = id // want `a record's message is a constant`
	r.Message = "constant"
	text := &r.Message // want `a record's message is a constant`
	*text = id
	mk := slog.NewRecord // want `slog.NewRecord taken as a value makes a record whose message no rule sees`
	_ = h.Handle(ctx, mk(time.Now(), slog.LevelInfo, id, 0))
	_ = (slog.NewRecord)(time.Now(), slog.LevelInfo, "constant", 0)
	_ = (slog.NewRecord)(time.Now(), slog.LevelInfo, id, 0) // want `a record's message is a constant`
}
