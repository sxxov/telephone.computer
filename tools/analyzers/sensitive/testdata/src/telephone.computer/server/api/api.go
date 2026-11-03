package api

import (
	"log/slog"

	"telephone.computer/shared/sensitive"
)

func Handle(text sensitive.Text, media sensitive.Media) {
	slog.Info("window", "text", sensitive.RevealText(text)) // want `RevealText reveals raw content: only server/ingest and server/llm may`
	reveal := sensitive.RevealMedia                         // want `RevealMedia reveals raw content`
	_ = reveal(media)
	slog.Info("window", "text", text)                   // a redacted value is fine
	wrapped := sensitive.NewText("a reply") // wrapping is allowed anywhere
	_ = wrapped
}
