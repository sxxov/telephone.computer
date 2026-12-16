package player

import (
	"bytes"
	"errors"
	"io"
	"net"
	"os"
	"time"
)

// errPeerClosed is a write's error once the peer has closed its end.
var errPeerClosed = errors.New("the peer closed the connection")

// pipeConn is one end of an in-memory connection whose writes never wait for the peer's read, as a socket's buffers
// spare its writer. net.Pipe's do wait: a client writing its close as it leaves and the player writing an answer then
// wait on each other's read forever. What an end wrote before it closed still reaches its peer, then the end of the
// stream, as over TCP.
type pipeConn struct {
	in, out *pipeHalf
}

// makePipe returns the two ends of a new connection.
func makePipe() (*pipeConn, *pipeConn) {
	one, other := newPipeHalf(), newPipeHalf()
	return &pipeConn{in: one, out: other}, &pipeConn{in: other, out: one}
}

func (conn *pipeConn) Read(b []byte) (int, error) {
	n, err := conn.in.read(b)
	if err != nil && err != io.EOF {
		err = &net.OpError{Op: "read", Net: "pipe", Addr: pipeAddress{}, Err: err}
	}
	return n, err
}

func (conn *pipeConn) Write(b []byte) (int, error) {
	n, err := conn.out.write(b)
	if err != nil {
		err = &net.OpError{Op: "write", Net: "pipe", Addr: pipeAddress{}, Err: err}
	}
	return n, err
}

// Close discards what the end has yet to read and ends its peer's stream once the peer has read what came before.
func (conn *pipeConn) Close() error {
	conn.in.lock()
	closed := conn.in.readerClosed
	conn.in.buffered.Reset()
	conn.in.readerClosed = true
	conn.in.unlock()
	conn.out.lock()
	conn.out.writerClosed = true
	conn.out.unlock()
	if closed {
		return &net.OpError{Op: "close", Net: "pipe", Addr: pipeAddress{}, Err: net.ErrClosed}
	}
	return nil
}

func (conn *pipeConn) LocalAddr() net.Addr  { return pipeAddress{} }
func (conn *pipeConn) RemoteAddr() net.Addr { return pipeAddress{} }

func (conn *pipeConn) SetDeadline(at time.Time) error {
	conn.in.setDeadline(&conn.in.readDeadline, at)
	conn.out.setDeadline(&conn.out.writeDeadline, at)
	return nil
}

// SetReadDeadline also ends a read already waiting, as http.Server's Hijack needs: it sets a past deadline to stop
// its own read of the connection it hands over.
func (conn *pipeConn) SetReadDeadline(at time.Time) error {
	conn.in.setDeadline(&conn.in.readDeadline, at)
	return nil
}

func (conn *pipeConn) SetWriteDeadline(at time.Time) error {
	conn.out.setDeadline(&conn.out.writeDeadline, at)
	return nil
}

// pipeAddress is the address of either end of a pipe: it has no other.
type pipeAddress struct{}

func (pipeAddress) Network() string { return "pipe" }
func (pipeAddress) String() string  { return "pipe" }

// pipeHalf is one direction of a connection: what its writer wrote that its reader has yet to read. Its lock is a token
// in one of two channels, the one that says whether a read would return now, so a read waits on a channel, which a
// synctest bubble sees as blocked.
type pipeHalf struct {
	readable, idle             chan struct{}
	buffered                   bytes.Buffer
	readerClosed, writerClosed bool
	readDeadline               deadline // the reader's
	writeDeadline              deadline // the writer's
}

func newPipeHalf() *pipeHalf {
	half := &pipeHalf{readable: make(chan struct{}, 1), idle: make(chan struct{}, 1)}
	half.unlock()
	return half
}

func (half *pipeHalf) lock() {
	select {
	case <-half.readable:
	case <-half.idle:
	}
}

// unlock hands the token back to the channel that says whether a read would return now.
func (half *pipeHalf) unlock() {
	if half.buffered.Len() > 0 || half.readerClosed || half.writerClosed || half.readDeadline.isPassed() {
		half.readable <- struct{}{}
	} else {
		half.idle <- struct{}{}
	}
}

func (half *pipeHalf) read(b []byte) (int, error) {
	<-half.readable
	defer half.unlock()
	switch {
	case half.readerClosed:
		return 0, net.ErrClosed
	case half.readDeadline.isPassed():
		return 0, os.ErrDeadlineExceeded
	case half.buffered.Len() > 0:
		return half.buffered.Read(b)
	}
	return 0, io.EOF
}

func (half *pipeHalf) write(b []byte) (int, error) {
	half.lock()
	defer half.unlock()
	switch {
	case half.writerClosed:
		return 0, net.ErrClosed
	case half.writeDeadline.isPassed():
		return 0, os.ErrDeadlineExceeded
	case half.readerClosed:
		return 0, errPeerClosed
	}
	return half.buffered.Write(b)
}

// setDeadline sets one of the half's deadlines. A timer wakes a read waiting when it passes: unlocking says again
// whether a read would return.
func (half *pipeHalf) setDeadline(d *deadline, at time.Time) {
	half.lock()
	defer half.unlock()
	if d.timer != nil {
		d.timer.Stop()
	}
	d.at, d.timer = at, nil
	if wait := time.Until(at); !at.IsZero() && wait > 0 {
		d.timer = time.AfterFunc(wait, func() {
			half.lock()
			half.unlock()
		})
	}
}

// deadline is when a half's wait ends, and the timer that wakes the wait then.
type deadline struct {
	at    time.Time
	timer *time.Timer
}

func (d *deadline) isPassed() bool { return !d.at.IsZero() && !time.Now().Before(d.at) }
