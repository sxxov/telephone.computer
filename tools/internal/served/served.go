// Package served names what the Go generators declare to serve each service of schema/: the server API handler's
// constructor, the core's dispatcher with a field per service, and the platform host's client. tools/cmd/codegen
// writes these names and the layout's mounts rule finds where product code uses them, so both read them here.
package served

import "strings"

// ServicesType is the core dispatcher's struct, with a field per service of its package, which Call and Subscribe
// dispatch to.
const ServicesType = "Services"

// FormatServicesField returns the field of ServicesType that holds service: its name less "Service".
func FormatServicesField(service string) string { return strings.TrimSuffix(service, "Service") }

// FormatHandlerConstructor returns the name of the function that serves a server API service over Connect.
// connect-go names its own constructor the same way, which the generated one wraps.
func FormatHandlerConstructor(service string) string { return "New" + service + "Handler" }

// FormatHostConstructor returns the name of the function that makes the platform host's client from the app
// binding's call.
func FormatHostConstructor(service string) string { return "New" + service + "Client" }
