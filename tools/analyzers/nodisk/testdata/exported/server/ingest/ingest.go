// Package ingest reaches net only through a shared package loaded from export data, and imports no net/http: the
// net it reaches holds UDPConn and Addr, but neither Conn, PacketConn nor Listener.
package ingest

import "telephone.computer/shared/packets"

// Opened takes a packet connection from another package.
func Opened() {
	_ = packets.UDP()
}
