package phone

import (
	"bytes"
	"testing"

	"go.mau.fi/whatsmeow/types"

	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/replay"
	"telephone.computer/core/replay/player"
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

// FindRecordedCompanion is player.FindRecordedCompanion, failing the test if the case's first send names none.
func FindRecordedCompanion(t testing.TB, entries []replay.RecordingEntry) types.JID {
	t.Helper()
	companion, err := player.FindRecordedCompanion(entries)
	if err != nil {
		t.Fatal(err)
	}
	return companion
}
