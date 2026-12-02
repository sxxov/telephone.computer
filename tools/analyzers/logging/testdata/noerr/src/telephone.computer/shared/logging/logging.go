// Package logging stands for shared/logging after its Attrs.LogErr is renamed: the core's rule finds no LogErr to
// refuse.
package logging

import "log/slog"

type Attrs struct{}

var Attr Attrs

func (Attrs) LogText(error) slog.Attr     { return slog.Attr{} }
func (Attrs) LogErrClass(error) slog.Attr { return slog.Attr{} }
