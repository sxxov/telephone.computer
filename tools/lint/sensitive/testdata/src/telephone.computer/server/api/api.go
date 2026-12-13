package api

import (
	"log/slog"

	"telephone.computer/shared/sensitive"
)

func ServeRoute(text sensitive.Text, media sensitive.Media, token sensitive.Secret) {
	slog.Info("window", "text", sensitive.RevealText(text)) // want `RevealText reveals raw content: only server/ingest and server/llm may`
	reveal := sensitive.RevealMedia                         // want `RevealMedia reveals raw content`
	_ = reveal(media)
	_ = sensitive.RevealSecret(token)       // want `RevealSecret reveals a secret: only server/identity, server/llm, server/replica, server/billing, server/push/fcm, server/push/apns, server/google and core/push may`
	slog.Info("window", "text", text)       // a redacted value is fine
	wrapped := sensitive.NewText("a reply") // wrapping is allowed anywhere
	_ = wrapped
	_ = sensitive.NewSecret("issued")
}

func revealDoorbell(id sensitive.Identifier) {
	_ = sensitive.RevealIdentifier(id) // want `RevealIdentifier reveals an opaque push identifier: only server/push/fcm, server/push/apns and core/doorbell may`
}
