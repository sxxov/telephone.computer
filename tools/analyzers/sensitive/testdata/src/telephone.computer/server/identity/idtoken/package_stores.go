package idtoken

import (
	"fmt"

	"telephone.computer/shared/sensitive"
)

var initializedSecret = sensitive.RevealSecret(sensitive.Secret{}) // want `a revealed secret goes where it may leave`

// A function literal a package variable's initializer holds is judged as a function's body is.
var printsSecretInLiteral = func(s sensitive.Secret) {
	fmt.Println(sensitive.RevealSecret(s)) // want `a revealed secret goes where it may leave`
}
