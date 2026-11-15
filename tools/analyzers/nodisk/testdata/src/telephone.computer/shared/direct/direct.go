// Package direct is a stub of shared/direct's transports. It sets a dialer, outside the content path: the rule does
// not reach it.
package direct

import (
	"context"
	"crypto/tls"
	"net"
	"net/http"
	"time"
)

func Transport() *http.Transport { return http.DefaultTransport.(*http.Transport).Clone() }

func Hasty(connect time.Duration) *http.Transport {
	t := Transport()
	t.DialContext = (&net.Dialer{Timeout: connect}).DialContext
	return t
}

// The exports below hand over a socket under names no rule lists, as round 2's Dial did: a connection of each of net's
// three interfaces, a concrete one, a dialer, and values that hold connections.

func Dial(network, address string) (net.Conn, error) { return net.Dial(network, address) }

func Listen(network, address string) (net.Listener, error) { return net.Listen(network, address) }

func ListenPacket(network, address string) (net.PacketConn, error) { return net.ListenPacket(network, address) }

func DialTLS(network, address string) (*tls.Conn, error) { return tls.Dial(network, address, nil) }

func Dialer() func(context.Context, string, string) (net.Conn, error) { return (&net.Dialer{}).DialContext }

func Conns() []net.Conn { return nil }

// Peers and DialFunc hold and return a connection under a name of their own.
type (
	Peers    []net.Conn
	DialFunc func() (net.Conn, error)
)

var Peered Peers

var Dialing DialFunc

var Accepted chan net.Conn

var Pool struct{ Conn net.Conn }

// Held holds a concrete connection by value, whose methods are its pointer's.
var Held struct{ TLS tls.Conn }

// Redial is a function type that returns itself, and no connection.
type Redial func() Redial

// Addressed has a LocalAddr, but not net.Conn's.
type Addressed struct{}

func (Addressed) LocalAddr() string { return "" }
