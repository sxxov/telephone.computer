package account

import (
	"bufio"
	"errors"
	"fmt"
	"net"
	"strings"
)

// The keypad's lines. A person asks the phone its number, or types on it the code the app shows; each line has one
// answer line. The keypad quotes nothing it is sent, so no answer carries a code.
const (
	askNumber   = "number"
	enterPrefix = "code "
	accepted    = "ok"
	refused     = "refused"
)

// maxLine bounds a keypad line: a pairing code is eight characters and a dash.
const maxLine = 64

// ListenKeypad opens the phone's keypad on the loopback port, so a journey, playing the person, asks the phone its
// number and types the code the app shows. It listens on 127.0.0.1 alone, never another interface, until the reporter's
// user is done, and answers each connection's lines in turn. It returns the address it listens on.
func (a *Account) ListenKeypad(port string) (net.Addr, error) {
	listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", port))
	if err != nil {
		return nil, fmt.Errorf("account: the keypad: %w", err)
	}
	a.reporter.RegisterCleanup(func() {
		if err := listener.Close(); err != nil {
			a.reporter.ReportError("account: closing the keypad: %v", err)
		}
	})
	go func() {
		for {
			conn, err := listener.Accept()
			if errors.Is(err, net.ErrClosed) {
				return
			}
			if err != nil {
				a.reporter.ReportError("account: the keypad stopped: %v", err)
				return
			}
			go a.serveKeypad(conn)
		}
	}()
	return listener.Addr(), nil
}

// serveKeypad answers one connection's lines until it closes or sends a line too long to be one.
func (a *Account) serveKeypad(conn net.Conn) {
	defer func() {
		if err := conn.Close(); err != nil && !errors.Is(err, net.ErrClosed) {
			a.reporter.ReportError("account: closing a keypad connection: %v", err)
		}
	}()
	lines := bufio.NewScanner(conn)
	lines.Buffer(make([]byte, maxLine), maxLine)
	for lines.Scan() {
		if _, err := fmt.Fprintln(conn, a.AnswerKeypad(lines.Text())); err != nil {
			return
		}
	}
}

// AnswerKeypad answers one keypad line: the account's number to askNumber, accepted or refused to a code entered, and
// refused to anything else.
func (a *Account) AnswerKeypad(line string) string {
	switch {
	case line == askNumber:
		return Number
	case strings.HasPrefix(line, enterPrefix):
		if a.EnterPairingCode(strings.TrimPrefix(line, enterPrefix)) != nil {
			return refused
		}
		return accepted
	}
	return refused
}
