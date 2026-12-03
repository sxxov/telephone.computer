package phone

import (
	"bytes"
	"testing"

	"go.mau.fi/whatsmeow/types"

	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/replay"
)

// ReadRecordedCase returns the lines of the named WhatsApp case, which a test serves through the phone.
func ReadRecordedCase(t testing.TB, name string) []replay.RecordingEntry {
	t.Helper()
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", name)))
	if err != nil {
		t.Fatal(err)
	}
	return entries
}

// FindRecordedCompanion returns the recording client's own LID, with its device, as a case's first send names it: the
// companion the case's phone links (Server.AddPhoneWithLID), so the replay's client is the recording's.
func FindRecordedCompanion(t testing.TB, entries []replay.RecordingEntry) types.JID {
	t.Helper()
	for _, entry := range entries {
		if send, ok := entry.Decoded.(*replay.SendResult); ok {
			if sender := send.Response.Sender; sender.Server == types.HiddenUserServer {
				return sender
			}
			break
		}
	}
	t.Fatal("the case's first send is not by the client's LID")
	return types.EmptyJID
}
