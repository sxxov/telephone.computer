package idtoken

import "telephone.computer/shared/sensitive"

var initializedSecret = sensitive.RevealSecret(sensitive.Secret{}) // want `a revealed secret goes where it may leave`
