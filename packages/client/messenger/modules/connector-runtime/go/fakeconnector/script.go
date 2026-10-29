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
// and named by the source; direct chats are LID conversations with no name
// of their own, so the app titles them by the other person, as on real
// WhatsApp. People are lid- user ids, named as WhatsApp knows them (C122):
// saved contacts, Ben who is not saved but set a name and whose number is
// known, and Mei whose number is hidden. Aisha and Project Falcon have
// photos, and Aisha sends a photo (media.go). Message times count back from
// the pairing time, so the chat list order is fixed: Project Falcon, Aisha
// Rahman, Mum, Badminton Club, then Ben. The questions end in "?" or "？" so
// a test model can flag them replyable.

// me marks a message the paired user sent. A message the user sent from their phone names the user by a hidden id of
// their own (ownLID), as WhatsApp does, not by the number they linked with (C150): the bridge still says it is theirs.
const (
	me     = ""
	ownLID = "lid-299999999901"
)

// person is a WhatsApp user as whatsmeow knows them: the name the paired
// user saved, the name they set (push name), and their number when known.
type person struct {
	id    networkid.UserID
	saved string
	push  string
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

// receipt is one person's delivered or read receipt for the user's messages up to line upTo (1-based), arriving
// afterMinutes after that line was sent. A delivered receipt names the user's messages up to the line, a read one
// reads up to the newest of them. from is nobody for the chat's other person.
type receipt struct {
	read         bool
	upTo         int
	afterMinutes int
	from         *person
}

type chat struct {
	id networkid.PortalID
	// name is a group's name; a direct chat has none, as on WhatsApp.
	name   string
	direct bool
	people []person
	lines  []line
	// avatar is a group's own photo, if it has one.
	avatar *picture
	// photos are the lines that are photos, by 1-based index; their text is
	// the caption.
	photos map[int]picture
	// late are the lines the source hands over after the chat's others, though they are older than some: history that
	// arrives late, by 1-based index. A late line is not newer than the line before it.
	late map[int]bool
	// receipts are what the source tells of the user's messages after they were sent.
	receipts []receipt
}

var (
	aisha  = person{"lid-201000000001", "Aisha Rahman", "Aisha", "+60123456781"}
	ben    = person{"lid-201000000002", "", "Ben", "+15550100006"}
	meiLin = person{"lid-201000000003", "", "Mei", ""}
	mum    = person{"lid-201000000004", "Mum", "Siti", "+60123456784"}
	daniel = person{"lid-201000000005", "Daniel Wong", "Dan", "+60123456785"}
	self   = person{me, "", "", ""}
	// phone is the user writing from their phone, named by their hidden id.
	phone = person{ownLID, "", "", ""}
)

// name is the person's one name, as the runtime's WhatsApp name template
// gives it to the bridge: saved, else push name, else number.
func (who person) name() string {
	for _, name := range []string{who.saved, who.push, who.phone} {
		if name != "" {
			return name
		}
	}
	return ""
}

var script = []chat{
	{
		id: "120363000000000101@g.us", name: "Project Falcon", people: []person{aisha, ben, meiLin}, avatar: &falconAvatar,
		lines: []line{
			{ben, 95, "Morning all, the client moved the review to Friday", 0},
			{meiLin, 90, "OK, I will update the project timeline today", 0},
			{self, 60, "Thanks, I will tell the design team", 0},
			{ben, 42, "Who can send the lychee deck to the client before 3pm?", 0},
			{aisha, 20, "I can send the first half after lunch", 4},
			{meiLin, 12, "明天的会议几点开始？", 0},
			{ben, 10, "Jom makan tengah hari lepas mesyuarat esok?", 0},
		},
		// Ben and Aisha have read the user's message, Mei has not: in a group it is delivered until everyone has.
		receipts: []receipt{{read: true, upTo: 3, afterMinutes: 5, from: &ben}, {read: true, upTo: 3, afterMinutes: 7, from: &aisha}},
	},
	{
		id: "201000000001@lid", direct: true, people: []person{aisha},
		lines: []line{
			{aisha, 300, "Are you back from Penang yet?", 0},
			{self, 290, "Got back last night, the durian was worth it", 0},
			{aisha, 240, "Haha nice. Lunch on Thursday?", 0},
			{self, 235, "Thursday works, the usual place?", 3},
			{aisha, 232, "This one, by the station", 0},
			{aisha, 30, "Can you book a table for four at 12:30?", 0},
			// History that arrives late: older than the lines before it, so the timeline puts it at its time.
			{aisha, 280, "Forgot to say, the table is under Rahman", 0},
		},
		photos: map[int]picture{5: lunchPhoto},
		late:   map[int]bool{7: true},
		// Aisha has read the first of the user's messages and had the second delivered.
		receipts: []receipt{{upTo: 4, afterMinutes: 1}, {read: true, upTo: 2, afterMinutes: 5}},
	},
	{
		id: "201000000004@lid", direct: true, people: []person{mum},
		lines: []line{
			{mum, 1500, "Dinner at home on Sunday?", 0},
			{self, 1490, "Yes, I will bring dessert", 0},
			{mum, 1400, "Bring the kids too", 0},
			// The user's reply from their phone, which names them by a hidden id.
			{phone, 1300, "Will do, see you Sunday", 0},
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
		id: "201000000002@lid", direct: true, people: []person{ben},
		lines: []line{
			{ben, 4400, "I left your racket at the front desk", 0},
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

// latest is the time of the chat's newest message, which is not the last line when a late one closes it.
func (item chat) latest(pairedAt time.Time) time.Time {
	newest := item.lines[0].at(pairedAt)
	for _, entry := range item.lines {
		if at := entry.at(pairedAt); at.After(newest) {
			newest = at
		}
	}
	return newest
}

func (entry line) at(pairedAt time.Time) time.Time {
	return pairedAt.Add(-time.Duration(entry.minutesBefore) * time.Minute).Truncate(time.Second)
}
