package replay

import (
	"testing"

	"telephone.computer/core/replay/replaytest"
)

// A handler that refuses an event stops the replay at its line, as whatsmeow stops acknowledging; a withheld line
// stops it too, since it holds no event to hand over.
func TestAReplayStopsAtARefusedEventAndAtAWithheldLine(t *testing.T) {
	t.Parallel()
	_, entries, err := readCase(replaytest.Path(replaytest.Root(t), whatsApp, "phone-sends"))
	if err != nil {
		t.Fatal(err)
	}
	handed := 0
	refuseThird := func(evt any) bool {
		handed++
		return handed < 3
	}
	if err := Play(refuseThird, entries); err == nil || handed != 3 {
		t.Errorf("a refused third event let the replay go on: %d handed, %v", handed, err)
	}
	withheld := append([]Entry{{Line: Line{Kind: KindWithheld, Reason: "event: unlisted type"}}}, entries...)
	if Play(func(any) bool { return true }, withheld) == nil {
		t.Error("a withheld line replayed")
	}
}
