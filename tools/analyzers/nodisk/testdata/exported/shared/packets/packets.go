// Package packets hands over a packet connection. Outside the pattern the check runs on, it loads from export data,
// whose net then holds what this package names: UDPConn and Addr, but no Conn or PacketConn.
package packets

import "net"

// UDP is a packet connection.
func UDP() *net.UDPConn { return nil }
