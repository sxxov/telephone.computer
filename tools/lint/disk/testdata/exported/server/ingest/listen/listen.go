// Package listen reaches net only through a shared package loaded from export data, and imports no net/http: the net
// it reaches holds TCPListener, Conn and Addr, but no Listener.
package listen

import "telephone.computer/shared/listeners"

// Listened takes a listener from another package.
func Listened() {
	_ = listeners.TCP()
}
