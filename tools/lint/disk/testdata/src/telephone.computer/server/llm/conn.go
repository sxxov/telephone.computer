package llm

import (
	"context"
	"net/http"

	"telephone.computer/shared/direct"
)

// Handed takes a socket from another package's function, whatever its name: a connection of each of net's three
// interfaces, a concrete one, a dialer and the connection it dials, and values that hold connections.
func Handed(ctx context.Context) {
	_, _ = direct.Dial("unix", "/run/log.sock") // want `direct.Dial \(func\(network string, address string\) \(net.Conn, error\)\) is a connection, holds one or returns one: the content path holds raw content in memory alone`
	_, _ = direct.Listen("tcp", ":0")           // want `direct.Listen \(.*net.Listener.*\) is a connection`
	_, _ = direct.ListenPacket("udp", ":0")     // want `direct.ListenPacket \(.*net.PacketConn.*\) is a connection`
	_, _ = direct.DialTLS("tcp", "log:443")     // want `direct.DialTLS \(.*\*tls.Conn.*\) is a connection`
	dial := direct.Dialer()                     // want `direct.Dialer \(func\(\) func\(.*\) \(net.Conn, error\)\) is a connection`
	_, _ = dial(ctx, "unix", "/run/log.sock")   // want `dial \(.*\) is a connection`
	_ = direct.Conns()                          // want `direct.Conns \(func\(\) \[\]net.Conn\) is a connection`
	conn, ok := <-direct.Accepted               // want `<-direct.Accepted \(\(net.Conn, bool\)\) is a connection`
	_, _ = conn, ok                             // want `conn \(net.Conn\) is a connection`
	_ = direct.Pool.Conn                        // want `direct.Pool.Conn \(net.Conn\) is a connection`
	_, _ = direct.Held.TLS.Write(nil)           // want `direct.Held.TLS \(tls.Conn\) is a connection`
	_ = append(direct.Conns(), conn)            // want `append\(direct.Conns\(\), conn\) \(\[\]net.Conn\) is a connection`
	_ = direct.Peered                           // want `direct.Peered \(direct.Peers\) is a connection`
	_ = direct.Dialing                          // want `direct.Dialing \(direct.DialFunc\) is a connection`
	_ = &direct.Bound{}                         // want `&direct.Bound{} \(\*direct.Bound\) is a connection`
}

// Hijacked takes the socket a request came in on, from net/http itself.
func Hijacked(w http.ResponseWriter) {
	_, _, _ = w.(http.Hijacker).Hijack() // want `w.\(http.Hijacker\).Hijack \(.*net.Conn.*\) is a connection`
}

// Unconnected holds no connection: a function type that returns itself, a LocalAddr that is not net.Conn's and an
// Addr that is not net.Listener's.
func Unconnected() {
	var again direct.Redial
	_ = again
	_ = direct.Addressed{}.LocalAddr()
	_ = direct.Located{}.Addr("log")
}
