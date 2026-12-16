package player

import (
	"testing"
	"testing/synctest"

	waBinary "go.mau.fi/whatsmeow/binary"

	"telephone.computer/shared/harness/sink"
)

// A retry receipt says the companion could not open the message it names: a failure the player reports, never the
// line taken. Only a delivery receipt, of the types whatsmeow sends for a message it opened, marks the message taken.
func TestARetryReceiptIsReportedAndMarksNothingTaken(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		server, err := New(Reporter{ReportError: checked.Errorf, RegisterCleanup: checked.Cleanup}, t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		const retried, delivered, inactive = "3EB0000000000001", "3EB0000000000002", "3EB0000000000003"
		server.recordReceipt(&waBinary.Node{Tag: "receipt", Attrs: waBinary.Attrs{"id": retried, "type": "retry"}})
		server.recordReceipt(&waBinary.Node{Tag: "receipt", Attrs: waBinary.Attrs{"id": delivered}})
		server.recordReceipt(&waBinary.Node{Tag: "receipt", Attrs: waBinary.Attrs{"id": inactive, "type": "inactive"}})
		if server.receipted[retried] || !server.receipted[delivered] || !server.receipted[inactive] {
			t.Errorf("taken: %v; want the delivered and the inactive, not the retried", server.receipted)
		}
		if reported := checked.End(); len(reported) != 1 {
			t.Errorf("the player reported %q; want the retry alone", reported)
		}
	})
}
