package bridge

import (
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core/harness/network"
)

// makeRoomRules returns the network stating who may post in a chat: the level a message needs, and the user's own
// level and membership, which the member list gives.
func makeRoomRules(message, own int, membership event.Membership) bridgev2.ChatInfo {
	return bridgev2.ChatInfo{Members: &bridgev2.ChatMemberList{IsFull: true,
		MemberMap: bridgev2.ChatMemberMap{
			"me":    {EventSender: me, Membership: membership, PowerLevel: &own},
			"alice": {EventSender: alice, PowerLevel: new(0)},
		},
		PowerLevels: &bridgev2.PowerLevelOverrides{EventsDefault: &message}}}
}

// makeRulesChange returns the network stating a change of who may post in a chat, and only that: a member's change, or
// the level a message needs.
func makeRulesChange(key networkid.PortalKey, n int, change bridgev2.ChatMemberList) *simplevent.ChatInfoChange {
	return &simplevent.ChatInfoChange{EventMeta: makeEventMeta(key, bridgev2.RemoteEventChatInfoChange, bridgev2.EventSender{}, n),
		ChatInfoChange: &bridgev2.ChatInfoChange{MemberChanges: &change}}
}

// A chat keeps who may post in it as its room states it, whether the room is made with the rules or a change states
// only part of them, as bridgev2 hands the Matrix side one: the level a message needs, the user's own, and whether the
// user is in the room.
func TestAChatKeepsWhoCanPostInItAsItsRoomStatesIt(t *testing.T) {
	t.Parallel()
	level := func(message int) bridgev2.ChatMemberList {
		return bridgev2.ChatMemberList{PowerLevels: &bridgev2.PowerLevelOverrides{EventsDefault: &message}}
	}
	membership := func(m event.Membership) bridgev2.ChatMemberList {
		return bridgev2.ChatMemberList{MemberMap: bridgev2.ChatMemberMap{"me": {EventSender: me, Membership: m}}}
	}
	for name, tc := range map[string]struct {
		info    bridgev2.ChatInfo
		changes []bridgev2.ChatMemberList
		message int64
		own     int64
		member  event.Membership
	}{
		"a room that lists no members": {info: bridgev2.ChatInfo{}, member: event.MembershipJoin},
		"a room where all may post":    {info: makeRoomRules(0, 0, event.MembershipJoin), member: event.MembershipJoin},
		"a room where admins post, and the user is none": {info: makeRoomRules(50, 0, event.MembershipJoin),
			message: 50, member: event.MembershipJoin},
		"a room where admins post, and the user is one": {info: makeRoomRules(50, 50, event.MembershipJoin),
			message: 50, own: 50, member: event.MembershipJoin},
		"a room the user is not listed in": {info: bridgev2.ChatInfo{Members: &bridgev2.ChatMemberList{
			MemberMap: bridgev2.ChatMemberMap{"alice": {EventSender: alice}}}}, member: event.MembershipLeave},
		"a room made open again by a change that states the level alone": {info: makeRoomRules(50, 0, event.MembershipJoin),
			changes: []bridgev2.ChatMemberList{level(0)}, member: event.MembershipJoin},
		"an open room made admins' only by a change that states the level alone": {
			info: makeRoomRules(0, 0, event.MembershipJoin), changes: []bridgev2.ChatMemberList{level(50)}, message: 50,
			member: event.MembershipJoin},
		"a room the user is made an admin of by a change that states the user alone": {
			info: makeRoomRules(50, 0, event.MembershipJoin), message: 50, own: 50, member: event.MembershipJoin,
			changes: []bridgev2.ChatMemberList{{MemberMap: bridgev2.ChatMemberMap{"me": {EventSender: me,
				PowerLevel: new(50)}}}}},
		"a room the user leaves": {info: makeRoomRules(0, 0, event.MembershipJoin),
			changes: []bridgev2.ChatMemberList{membership(event.MembershipLeave)}, member: event.MembershipLeave},
		"a room the user leaves and is added to again": {info: makeRoomRules(0, 0, event.MembershipJoin),
			changes: []bridgev2.ChatMemberList{membership(event.MembershipLeave), membership(event.MembershipJoin)},
			member:  event.MembershipJoin},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), &world{info: tc.info})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			events := []bridgev2.RemoteEvent{makeMessage(family, "m1", alice, 1, makeText("hi"))}
			for i, change := range tc.changes {
				events = append(events, makeRulesChange(family, 2+i, change))
			}
			if err := b.send(events...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), family)
			if err != nil {
				t.Fatal(err)
			}
			if got.chat.MessageLevel != tc.message || got.chat.OwnLevel != tc.own ||
				event.Membership(got.chat.Membership) != tc.member {
				t.Errorf("the chat needs level %d to post, the user has %d and is %q; want %d, %d and %q",
					got.chat.MessageLevel, got.chat.OwnLevel, got.chat.Membership, tc.message, tc.own, tc.member)
			}
		})
	}
}
