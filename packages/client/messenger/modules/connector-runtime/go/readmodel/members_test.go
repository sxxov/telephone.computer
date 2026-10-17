package readmodel

import (
	"testing"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

func ghostMXID(id string) string { return string(localmatrix.GhostMXID(networkid.UserID(id))) }

func memberIDs(members []Member) []string {
	ids := make([]string, 0, len(members))
	for _, member := range members {
		ids = append(ids, member.UserID)
	}
	return ids
}

func TestReadMembersListsJoinedPeopleAdminsFirstAndPagesStably(t *testing.T) {
	fixture := openReadModelFixture(t)
	levels := `{"users":{"` + ghostMXID("wei") + `":75,"` + ghostMXID("mum") + `":50,"` + string(localmatrix.OwnerID) + `":50}}`
	room := fixture.groupRoom(t, "club@g.us", "", 0, levels)
	for user, membership := range map[string]string{
		string(localmatrix.BotUserID): "join", string(localmatrix.OwnerID): "join",
		ghostMXID("wei"): "join", ghostMXID("mum"): "join", ghostMXID("ann"): "join", ghostMXID("bob"): "join",
		ghostMXID("invited"): "invite", ghostMXID("left"): "leave", "@someone:elsewhere": "join",
	} {
		fixture.member(t, room, user, membership)
	}
	chatKey := localmatrix.ChatKey("whatsapp", "owner", "club@g.us")

	all, err := ReadMembers(fixture.ctx, fixture.readers, MembersQuery{Network: "whatsapp", ChatKey: chatKey, Limit: 10})
	if err != nil || !all.Found || !all.Group || all.Total != 5 || all.More {
		t.Fatalf("members = %+v, %v", all, err)
	}
	// Admins first (the group's creator, then the linked account, then the other admin), then the rest by id.
	if got := memberIDs(all.Members); len(got) != 5 || got[0] != "wei" || got[1] != "owner" || got[2] != "mum" || got[3] != "ann" || got[4] != "bob" {
		t.Fatalf("member order %v", got)
	}
	if !all.Members[0].Admin || all.Members[0].Self || !all.Members[1].Self || !all.Members[1].Admin || all.Members[3].Admin {
		t.Fatalf("roles %+v", all.Members)
	}

	var paged []string
	for after := 0; ; {
		page, err := ReadMembers(fixture.ctx, fixture.readers, MembersQuery{Network: "whatsapp", ChatKey: chatKey, After: after, Limit: 2})
		if err != nil {
			t.Fatal(err)
		}
		paged = append(paged, memberIDs(page.Members)...)
		if !page.More {
			break
		}
		after += len(page.Members)
		if after > 10 {
			t.Fatal("paging did not finish")
		}
	}
	if len(paged) != 5 || paged[0] != "wei" || paged[4] != "bob" {
		t.Fatalf("paged members %v, want the same five", paged)
	}
}

func TestReadMembersAnswersNothingForADirectChatAndAnUnknownOne(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.whatsAppPortal(t, "dm@lid", "", "peer-1")
	fixture.save(t, whatsAppMessage("dm@lid", "m", "peer-1", "hi", 1))
	direct, err := ReadMembers(fixture.ctx, fixture.readers, MembersQuery{Network: "whatsapp", ChatKey: localmatrix.ChatKey("whatsapp", "owner", "dm@lid"), Limit: 5})
	if err != nil || !direct.Found || direct.Group || len(direct.Members) != 0 {
		t.Fatalf("direct chat members = %+v, %v", direct, err)
	}
	unknown, err := ReadMembers(fixture.ctx, fixture.readers, MembersQuery{Network: "whatsapp", ChatKey: localmatrix.ChatKey("whatsapp", "owner", "none@g.us"), Limit: 5})
	if err != nil || unknown.Found {
		t.Fatalf("unknown chat members = %+v, %v", unknown, err)
	}
	if _, err := ReadMembers(fixture.ctx, fixture.readers, MembersQuery{Network: "whatsapp", ChatKey: "x", Limit: 0}); err == nil {
		t.Fatal("a page of zero members was accepted")
	}
}
