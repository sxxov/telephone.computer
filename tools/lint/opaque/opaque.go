// Package opaque holds the arch tests that keep shared/sensitive's values opaque, as they hold raw content and the
// server's secrets: no value compares, none converts into another, and every method redacts.
package opaque
