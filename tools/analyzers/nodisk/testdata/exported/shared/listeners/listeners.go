// Package listeners hands over a listener. Outside the pattern the check runs on, it loads from export data, whose
// net then holds what this package names: TCPListener and Addr, but no Listener.
package listeners

import "net"

// TCP is a listener.
func TCP() *net.TCPListener { return nil }
