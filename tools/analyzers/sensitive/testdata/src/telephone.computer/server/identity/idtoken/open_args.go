package idtoken

import "telephone.computer/shared/sensitive"

func keepSecretArgument(_ string) {}

var openSecretArgument = keepSecretArgument

func sendSecretArgument(secret sensitive.Secret) {
	value := sensitive.RevealSecret(secret)
	keepSecretArgument(value) // want `a revealed secret goes where it may leave`
}
