package idtoken

// Ways round the flow rule a security review tried with a secret, each reported where the secret leaves.

import (
	"errors"
	"log/slog"

	"telephone.computer/shared/sensitive"
)

// B02 a secret kept in a package variable through a pointer alias.
var b02 string

func B02(token sensitive.Secret) { p := &b02; *p = sensitive.RevealSecret(token) } // want `a revealed secret goes where it may leave`

// B03 a secret in a long-lived struct, by an unexported helper.
type b03 struct{ last string }

func (c *b03) keep(token sensitive.Secret) { c.last = sensitive.RevealSecret(token) }
func (c *b03) B03(token sensitive.Secret)  { c.keep(token) } // want `a revealed secret goes where it may leave`

// Q09 a secret kept in a long-lived map through an alias, by an unexported helper.
type q09 struct{ seen map[string]bool }

func (c *q09) keep(token sensitive.Secret) { m := c.seen; m[sensitive.RevealSecret(token)] = true }
func (c *q09) Q09(token sensitive.Secret)  { c.keep(token) } // want `a revealed secret goes where it may leave`

// B04 an error built from a secret, returned by a helper only called.
func b04(token sensitive.Secret) error { return errors.New(sensitive.RevealSecret(token)) } // want `a revealed secret goes where it may leave`
func B04(token sensitive.Secret) error { return b04(token) }

// B05 a secret logged through a helper's parameter.
func b05(s string)               { slog.Info("x", "v", s) } // want `a revealed secret goes where it may leave`
func B05(token sensitive.Secret) { b05(sensitive.RevealSecret(token)) }
