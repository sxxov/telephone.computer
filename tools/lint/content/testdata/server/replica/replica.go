// Package replica reveals a key from the server's configuration (scope.SecretReaders), but issues and checks no
// credential a message carries, so it may not use a secret field.
package replica

import fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"

// Sign reads a credential it has no use for.
func Sign(given *fixturev1.Credential) string {
	return given.GetToken() // want `uses secret field fixture.v1.Credential.token: here a secret is a sensitive.Secret, which the generated handlers make, and only the packages that issue or check one \(scope.SecretFields\) use the field`
}
