package idtoken

import "telephone.computer/shared/sensitive"

type storedSecret struct{ Value string }

func (dst *storedSecret) storeSecret(secret sensitive.Secret) {
	value := sensitive.RevealSecret(secret)
	dst.Value = value // want `a revealed secret goes where it may leave`
}

func storeSecretLocally(secret sensitive.Secret) int {
	var dst storedSecret
	dst.storeSecret(secret)
	return len(dst.Value)
}
