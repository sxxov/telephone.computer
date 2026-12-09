package network_test

import (
	"slices"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/core/harness/network"
)

// A taker takes each send under an id of its own, and lists the chat of each in turn.
func TestATakerListsTheChatOfEachSend(t *testing.T) {
	t.Parallel()
	taker := &network.Taker{}
	chats := []networkid.PortalKey{{ID: "group", Receiver: "a"}, {ID: "dm", Receiver: "a"}}
	var ids []networkid.MessageID
	for _, key := range chats {
		msg := &bridgev2.MatrixMessage{}
		msg.Portal = &bridgev2.Portal{Portal: &database.Portal{PortalKey: key}}
		res, err := taker.HandleMatrixMessage(t.Context(), msg)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, res.DB.ID)
	}
	if got := taker.ListSentTo(); !slices.Equal(got, chats) {
		t.Errorf("the taker lists %v; want %v", got, chats)
	}
	if ids[0] == ids[1] {
		t.Errorf("the taker took both sends as %q; want an id each", ids[0])
	}
}
