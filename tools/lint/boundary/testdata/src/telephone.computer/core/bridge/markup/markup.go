// Package markup declares core/bridge/markup's HTML, its Scan for database/sql, and Sanitize, which makes it.
package markup

type HTML struct{ html string }

func (h *HTML) Scan(src any) error { return nil }

func Sanitize(formatted string) HTML { return HTML{html: formatted} }
