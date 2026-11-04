// Package replica signs the bucket's requests with its key, so it may read a secret.
package replica

import "telephone.computer/shared/sensitive"

func Sign(key sensitive.Secret) string { return sensitive.RevealSecret(key) }
