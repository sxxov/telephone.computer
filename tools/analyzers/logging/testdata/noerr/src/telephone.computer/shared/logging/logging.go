// Package logging stands for shared/logging after its Attrs.Err is renamed: the core's rule finds no Err to refuse.
package logging

import "log/slog"

type Attrs struct{}

var Attr Attrs

func (Attrs) Text(error) slog.Attr     { return slog.Attr{} }
func (Attrs) ErrClass(error) slog.Attr { return slog.Attr{} }
