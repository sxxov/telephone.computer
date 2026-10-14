//go:build fakeconnector

package fakeconnector

import (
	"fmt"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

// The chats every pairing gets, in WhatsApp's id shapes: groups are @g.us
// and named by the source; direct chats are LID or phone-number
// conversations with no name of their own, so the app titles them by the
// other person, as on real WhatsApp. People are lid- user ids, except one
// known only by their number. Message times count back from the pairing
// time, so the chat list order is fixed: Project Falcon, Aisha Rahman, Mum,
// Badminton Club, +15550100006. The questions end in "?" or "？" so a test
// model can flag them replyable.

// me marks a message the paired user sent.
const me = ""

type person struct {
	id   networkid.UserID
	name string
	// phone is the number WhatsApp gives as a tel: identifier, when known.
	phone string
}

type line struct {
	from person
	// minutesBefore is the message's age at pairing time.
	minutesBefore int
	text          string
	// replyTo is the 1-based index of the message this one quotes, or 0.
	replyTo int
}

type chat struct {
	id networkid.PortalID
	// name is a group's name; a direct chat has none, as on WhatsApp.
	name   string
	direct bool
	people []person
	lines  []line
}

var (
	aisha  = person{"lid-201000000001", "Aisha Rahman", ""}
	ben    = person{"lid-201000000002", "Ben Tan", ""}
	meiLin = person{"lid-201000000003", "Mei Ling", ""}
	mum    = person{"lid-201000000004", "Mum", ""}
	daniel = person{"lid-201000000005", "Daniel Wong", ""}
	// courier has no name: WhatsApp knows only their number.
	courier = person{"15550100006", "", "+15550100006"}
	self    = person{me, "", ""}
)

var script = []chat{
	{
		id: "120363000000000101@g.us", name: "Project Falcon", people: []person{aisha, ben, meiLin},
		lines: []line{
			{ben, 95, "Morning all, the client moved the review to Friday", 0},
			{meiLin, 90, "OK, I will update the project timeline today", 0},
			{self, 60, "Thanks, I will tell the design team", 0},
			{ben, 42, "Who can send the lychee deck to the client before 3pm?", 0},
			{aisha, 20, "I can send the first half after lunch", 4},
			{meiLin, 12, "明天的会议几点开始？", 0},
			{ben, 10, "Jom makan tengah hari lepas mesyuarat esok?", 0},
		},
	},
	{
		id: "201000000001@lid", direct: true, people: []person{aisha},
		lines: []line{
			{aisha, 300, "Are you back from Penang yet?", 0},
			{self, 290, "Got back last night, the durian was worth it", 0},
			{aisha, 240, "Haha nice. Lunch on Thursday?", 0},
			{self, 235, "Thursday works, the usual place?", 3},
			{aisha, 30, "Can you book a table for four at 12:30?", 0},
		},
	},
	{
		id: "201000000004@lid", direct: true, people: []person{mum},
		lines: []line{
			{mum, 1500, "Dinner at home on Sunday?", 0},
			{self, 1490, "Yes, I will bring dessert", 0},
			{mum, 1400, "Bring the kids too", 0},
		},
	},
	{
		id: "120363000000000102@g.us", name: "Badminton Club", people: []person{ben, daniel},
		lines: []line{
			{daniel, 3000, "Court 3 is booked for Saturday 8am", 0},
			{ben, 2990, "I'm in", 0},
			{self, 2980, "Count me in too", 0},
		},
	},
	{
		id: "15550100006@s.whatsapp.net", direct: true, people: []person{courier},
		lines: []line{
			{courier, 4400, "Your parcel is at the front desk", 0},
			{self, 4390, "Thanks, I will collect it this evening", 0},
		},
	},
}

func scriptChat(id networkid.PortalID) (chat, bool) {
	for _, item := range script {
		if item.id == id {
			return item, true
		}
	}
	return chat{}, false
}

func scriptPerson(id networkid.UserID) (person, bool) {
	for _, item := range script {
		for _, who := range item.people {
			if who.id == id {
				return who, true
			}
		}
	}
	return person{}, false
}

func (item chat) roomType() database.RoomType {
	if item.direct {
		return database.RoomTypeDM
	}
	return database.RoomTypeDefault
}

// senderJID is the WhatsApp JID a message id names its sender by.
func senderJID(from person, account networkid.UserLoginID) string {
	if from.id == me {
		return string(account) + "@s.whatsapp.net"
	}
	return waid.ParseUserID(from.id).String()
}

// messageID is the WhatsApp-shaped id of a chat's index-th (1-based) message:
// chat, sender and a raw id that never changes.
func messageID(chatIndex int, item chat, index int, account networkid.UserLoginID) networkid.MessageID {
	raw := fmt.Sprintf("3EB0%018X", uint64(chatIndex)<<32|uint64(index))
	return networkid.MessageID(fmt.Sprintf("%s:%s:%s", item.id, senderJID(item.lines[index-1].from, account), raw))
}

func (entry line) at(pairedAt time.Time) time.Time {
	return pairedAt.Add(-time.Duration(entry.minutesBefore) * time.Minute).Truncate(time.Second)
}
