package fcm

import (
	"log/slog"

	"telephone.computer/shared/sensitive"
)

func revealBoth(id sensitive.Identifier, secret sensitive.Secret) (string, string) {
	return sensitive.RevealIdentifier(id), sensitive.RevealSecret(secret)
}

func logKinds(id sensitive.Identifier, secret sensitive.Secret) {
	identifier, credential := revealBoth(id, secret)
	slog.Info("push", "id", identifier, "credential", credential) // want `a revealed identifier goes where it may leave` `a revealed secret goes where it may leave`
}
