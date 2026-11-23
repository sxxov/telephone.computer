// Package markup is core/bridge/markup as if HTML.Scan were renamed: Of is there, Scan is not.
package markup

type HTML struct{ html string }

func (h *HTML) Read(src any) error { return nil }

func Of(formatted string) HTML { return HTML{html: formatted} }
