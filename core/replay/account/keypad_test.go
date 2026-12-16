package account

import (
	"bufio"
	"fmt"
	"net"
	"testing"

	"telephone.computer/core/replay/player"
	"telephone.computer/shared/harness/sink"
)

// The keypad listens on the loopback interface alone. It answers the number to a person who asks it, refuses a code
// while no companion has asked for one and any line it does not know, and quotes back nothing it was sent.
func TestTheKeypadAnswersTheNumberAndRefusesWhatItCannotTake(t *testing.T) {
	t.Parallel()
	checked := &sink.T{TB: t}
	defer func() {
		if reported := checked.End(); len(reported) > 0 {
			t.Errorf("the account reported %q", reported)
		}
	}()
	account := &Account{reporter: player.Reporter{ReportError: checked.Errorf, RegisterCleanup: checked.Cleanup}}
	addr, err := account.ListenKeypad("0")
	if err != nil {
		t.Fatal(err)
	}
	if ip := addr.(*net.TCPAddr).IP; !ip.IsLoopback() {
		t.Fatalf("the keypad listens on %s; want the loopback interface alone", ip)
	}
	conn, err := net.Dial("tcp", addr.String())
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := conn.Close(); err != nil {
			t.Error(err)
		}
	}()
	answers := bufio.NewScanner(conn)
	for _, exchange := range []struct{ line, want string }{
		{"number", Number},
		{"code ABCD-EFGH", refused},
		{"ABCD-EFGH", refused},
		{"", refused},
	} {
		if _, err := fmt.Fprintln(conn, exchange.line); err != nil {
			t.Fatal(err)
		}
		if !answers.Scan() {
			t.Fatalf("the keypad answered %q with nothing: %v", exchange.line, answers.Err())
		}
		if got := answers.Text(); got != exchange.want {
			t.Errorf("the keypad answered %q with %q; want %q", exchange.line, got, exchange.want)
		}
	}
}
