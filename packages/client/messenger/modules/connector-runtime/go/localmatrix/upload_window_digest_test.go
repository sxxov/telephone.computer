package localmatrix

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"
)

func uploadWindowString(value string) *string { return &value }

func TestDigestUploadWindowGoldenVectors(t *testing.T) {
	tests := []struct {
		name       string
		window     UploadWindow
		members    []UploadWindowMember
		preimage   string
		wantDigest string
	}{
		{
			name: "one event preserves empty part and zero revision with null epoch",
			window: UploadWindow{
				ID: 14, ConnectionID: "c", Network: "instagram", AccountID: "acct",
				LinkEpoch: nil, AfterSequence: 0, ThroughSequence: 1, MemberCount: 1,
				IdentityDigest: "persisted-digest", ClosedAt: "2026-10-02T00:00:00Z",
			},
			members: []UploadWindowMember{{
				Sequence: 1, Kind: "event", EventID: "e", Network: "instagram",
				AccountID: "acct", PortalID: "p", ReceiverID: "r", MessageID: "m",
				PartID: uploadWindowString(""), RevisionID: uploadWindowString("0"),
				LinkEpoch: nil,
			}},
			// Independently encoded bytes; Python struct.pack(">Q", ...) and
			// hashlib.sha256 produced 86d0a0f545f2c24775f9a87dd3b52dde89ee08f84ca7189d0ced2bf234e71ce9.
			preimage: "74656c6570686f6e652e6c6f63616c2d75706c6f61642d77696e646f772e763100" +
				"01000000000000000163010000000000000009696e7374616772616d01000000000000000461636374" +
				"000000000000000000000000000000010000000000000001000000000000000001010100000000000000" +
				"0165010000000000000009696e7374616772616d01000000000000000461636374010000000000000001" +
				"70010000000000000001720100000000000000016d0100000000000000000100000000000000013000",
			wantDigest: "86d0a0f545f2c24775f9a87dd3b52dde89ee08f84ca7189d0ced2bf234e71ce9",
		},
		{
			name: "event and removal distinguish present empty and null identities",
			window: UploadWindow{
				ID: 99, ConnectionID: "connection-1", Network: "whatsapp", AccountID: "acct-1",
				LinkEpoch: uploadWindowString("epoch-1"), AfterSequence: 7,
				ThroughSequence: 9, MemberCount: 2, IdentityDigest: "persisted-digest",
				ClosedAt: "2026-10-02T01:02:03Z",
			},
			members: []UploadWindowMember{
				{
					Sequence: 8, Kind: "event", EventID: "$event", Network: "whatsapp",
					AccountID: "acct-1", PortalID: "!room", ReceiverID: "@acct-1",
					MessageID: "message-1", PartID: uploadWindowString(""),
					RevisionID: uploadWindowString("0"), LinkEpoch: uploadWindowString("epoch-1"),
				},
				{
					Sequence: 9, Kind: "removal", EventID: "$remove", Network: "whatsapp",
					AccountID: "acct-1", PortalID: "!room", ReceiverID: "@acct-1",
					MessageID: "message-1", PartID: nil, RevisionID: nil,
					LinkEpoch: uploadWindowString("epoch-1"),
				},
			},
			// Independently encoded with the same standard-library recipe; SHA-256:
			// 051597434124e27c3e93b7e18064650d341dcf480ea9e2f3c1a4a62d037251a5.
			preimage: "74656c6570686f6e652e6c6f63616c2d75706c6f61642d77696e646f772e763100" +
				"01000000000000000c636f6e6e656374696f6e2d310100000000000000087768617473617070010000000000000006616363742d31" +
				"00000000000000070000000000000009000000000000000201000000000000000765706f63682d31" +
				"000000000000000801010000000000000006246576656e740100000000000000087768617473617070010000000000000006616363742d31" +
				"01000000000000000521726f6f6d01000000000000000740616363742d310100000000000000096d6573736167652d31" +
				"0100000000000000000100000000000000013001000000000000000765706f63682d31" +
				"0000000000000009020100000000000000072472656d6f76650100000000000000087768617473617070010000000000000006616363742d31" +
				"01000000000000000521726f6f6d01000000000000000740616363742d310100000000000000096d6573736167652d31" +
				"000001000000000000000765706f63682d31",
			wantDigest: "051597434124e27c3e93b7e18064650d341dcf480ea9e2f3c1a4a62d037251a5",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			preimage, err := hex.DecodeString(test.preimage)
			if err != nil {
				t.Fatal(err)
			}
			golden := sha256.Sum256(preimage)
			if got := hex.EncodeToString(golden[:]); got != test.wantDigest {
				t.Fatalf("fixture preimage hash = %s, want %s", got, test.wantDigest)
			}
			if got := digestUploadWindow(test.window, test.members); got != test.wantDigest {
				t.Fatalf("digestUploadWindow() = %s, want %s", got, test.wantDigest)
			}
		})
	}
}

func TestDigestUploadWindowIdentitySensitivity(t *testing.T) {
	epoch := "epoch-1"
	window := UploadWindow{
		ID: 99, ConnectionID: "connection-1", Network: "whatsapp", AccountID: "acct-1",
		LinkEpoch: &epoch, AfterSequence: 7, ThroughSequence: 9, MemberCount: 2,
		IdentityDigest: "persisted-digest", ClosedAt: "2026-10-02T01:02:03Z",
	}
	baseMembers := []UploadWindowMember{
		{
			Sequence: 8, Kind: "event", EventID: "$event", Network: "whatsapp",
			AccountID: "acct-1", PortalID: "!room", ReceiverID: "@acct-1",
			MessageID: "message-1", PartID: uploadWindowString(""),
			RevisionID: uploadWindowString("0"), LinkEpoch: uploadWindowString(epoch),
		},
		{
			Sequence: 9, Kind: "removal", EventID: "$remove", Network: "whatsapp",
			AccountID: "acct-1", PortalID: "!room", ReceiverID: "@acct-1",
			MessageID: "message-1", LinkEpoch: uploadWindowString(epoch),
		},
	}
	base := digestUploadWindow(window, baseMembers)

	if got := digestUploadWindow(window, baseMembers); got != base {
		t.Fatalf("repeated digest changed: %s != %s", got, base)
	}
	metadataOnly := window
	metadataOnly.ID++
	metadataOnly.IdentityDigest = "changed-persisted-digest"
	metadataOnly.ClosedAt = "2026-10-03T12:00:00Z"
	if got := digestUploadWindow(metadataOnly, baseMembers); got != base {
		t.Fatalf("local ID, persisted digest or closure time changed identity digest: %s != %s", got, base)
	}
	removalEmptyPart := append([]UploadWindowMember(nil), baseMembers...)
	removalEmptyPart[1].PartID = uploadWindowString("")
	if got := digestUploadWindow(window, removalEmptyPart); got == base {
		t.Fatal("present empty removal part hashed like an absent part")
	}
	eventAbsentPart := append([]UploadWindowMember(nil), baseMembers...)
	eventAbsentPart[0].PartID = nil
	if got := digestUploadWindow(window, eventAbsentPart); got == base {
		t.Fatal("absent event part hashed like a present empty part")
	}
	changedOrder := []UploadWindowMember{baseMembers[1], baseMembers[0]}
	if got := digestUploadWindow(window, changedOrder); got == base {
		t.Fatal("member order did not affect the identity digest")
	}

	windowChanges := []struct {
		name   string
		mutate func(*UploadWindow)
	}{
		{"connection", func(value *UploadWindow) { value.ConnectionID += "x" }},
		{"network", func(value *UploadWindow) { value.Network = "instagram" }},
		{"account", func(value *UploadWindow) { value.AccountID += "x" }},
		{"after sequence", func(value *UploadWindow) { value.AfterSequence++ }},
		{"through sequence", func(value *UploadWindow) { value.ThroughSequence++ }},
		{"member count", func(value *UploadWindow) { value.MemberCount++ }},
		{"epoch", func(value *UploadWindow) { other := "epoch-2"; value.LinkEpoch = &other }},
	}
	for _, change := range windowChanges {
		t.Run(change.name, func(t *testing.T) {
			changed := window
			change.mutate(&changed)
			if got := digestUploadWindow(changed, baseMembers); got == base {
				t.Fatal("changed window identity retained the same digest")
			}
		})
	}

	memberChanges := []struct {
		name   string
		mutate func(*UploadWindowMember)
	}{
		{"sequence", func(value *UploadWindowMember) { value.Sequence++ }},
		{"kind", func(value *UploadWindowMember) { value.Kind = "removal" }},
		{"event ID", func(value *UploadWindowMember) { value.EventID += "x" }},
		{"network", func(value *UploadWindowMember) { value.Network = "instagram" }},
		{"account", func(value *UploadWindowMember) { value.AccountID += "x" }},
		{"portal", func(value *UploadWindowMember) { value.PortalID += "x" }},
		{"receiver", func(value *UploadWindowMember) { value.ReceiverID += "x" }},
		{"message", func(value *UploadWindowMember) { value.MessageID += "x" }},
		{"part", func(value *UploadWindowMember) { value.PartID = uploadWindowString("part") }},
		{"revision", func(value *UploadWindowMember) { value.RevisionID = uploadWindowString("1") }},
		{"epoch", func(value *UploadWindowMember) { value.LinkEpoch = uploadWindowString("epoch-2") }},
	}
	for _, change := range memberChanges {
		t.Run(change.name, func(t *testing.T) {
			changed := append([]UploadWindowMember(nil), baseMembers...)
			change.mutate(&changed[0])
			if got := digestUploadWindow(window, changed); got == base {
				t.Fatal("changed member identity retained the same digest")
			}
		})
	}
}
