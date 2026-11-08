// Package logging stands in for telephone.computer/shared/logging: the attributes of an error.
package logging

import "log/slog"

type Attrs struct{}

var Attr Attrs

func (Attrs) Err(error) slog.Attr { return slog.Attr{} }

func (Attrs) ErrClass(error) slog.Attr { return slog.Attr{} }
