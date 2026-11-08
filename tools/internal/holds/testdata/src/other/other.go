// Package other declares types of another package than kinds: a Target, and a struct that holds one.
package other

type Target struct{}

type Holder struct{ T Target }
