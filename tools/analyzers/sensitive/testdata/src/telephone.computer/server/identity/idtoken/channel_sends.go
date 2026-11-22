package idtoken

import "telephone.computer/shared/sensitive"

func SendSecretThroughAlias(dst chan<- string, secret sensitive.Secret) {
	alias := dst
	value := sensitive.RevealSecret(secret)
	alias <- value // want `a revealed secret goes where it may leave`
}
