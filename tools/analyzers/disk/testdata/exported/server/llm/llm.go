// Package llm reaches net only through net/http, as the content path does: loaded from export data, that net holds
// just the objects net/http names.
package llm

import "net/http"

// Hijacked takes the socket a request came in on.
func Hijacked(w http.ResponseWriter) {
	_, _, _ = w.(http.Hijacker).Hijack()
}
