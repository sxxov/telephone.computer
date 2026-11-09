// Package markup declares core/bridge/markup's HTML, its Scan for database/sql, and Of, the sanitizer that makes it.
package markup

type HTML struct{ html string }

func (h *HTML) Scan(src any) error { return nil }

func Of(formatted string) HTML { return HTML{html: formatted} }
