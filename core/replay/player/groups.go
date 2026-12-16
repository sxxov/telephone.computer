package player

import (
	"errors"
	"strconv"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/types"
)

// Group is a group chat as WhatsApp's server describes it to a companion: its name, who set the rules, and its
// participants. Announce is the group where only admins may send.
type Group struct {
	JID          types.JID
	Name         string
	Announce     bool
	Participants []GroupParticipant
}

// GroupParticipant is one account in a group, by the number it is known under there.
type GroupParticipant struct {
	JID   types.JID
	Admin bool
}

// ServeGroupCreated tells a companion made by LinkedWithLID that its account is in group, as WhatsApp's server does
// when the account is added to one: the group's whole description in a creation notification, which whatsmeow reads
// as the account joining.
func (s *Server) ServeGroupCreated(to types.JID, group Group) error {
	participants := make([]waBinary.Node, len(group.Participants))
	for i, member := range group.Participants {
		attrs := waBinary.Attrs{"jid": member.JID}
		if member.Admin {
			attrs["type"] = "admin"
		}
		participants[i] = waBinary.Node{Tag: "participant", Attrs: attrs}
	}
	content := participants
	if group.Announce {
		content = append(content, waBinary.Node{Tag: "announcement"})
	}
	info := waBinary.Node{Tag: "group", Attrs: waBinary.Attrs{"id": group.JID.User, "subject": group.Name,
		"creation": formatNow(), "s_t": formatNow(), "size": strconv.Itoa(len(group.Participants))}, Content: content}
	return s.serveGroupNotification(to, group.JID, waBinary.Node{Tag: "create", Attrs: waBinary.Attrs{"type": "created"},
		Content: []waBinary.Node{info}})
}

// ServeGroupAnnounce tells a companion that group's admins now alone may send, or that anyone may again.
func (s *Server) ServeGroupAnnounce(to, group types.JID, announce bool) error {
	tag := "not_announcement"
	if announce {
		tag = "announcement"
	}
	return s.serveGroupNotification(to, group, waBinary.Node{Tag: tag, Attrs: waBinary.Attrs{"v_id": formatNow()}})
}

// ServeGroupRemoved tells a companion that member, which may be its own account, left group or was removed from it.
func (s *Server) ServeGroupRemoved(to, group, member types.JID) error {
	return s.serveGroupNotification(to, group, waBinary.Node{Tag: "remove", Content: []waBinary.Node{
		{Tag: "participant", Attrs: waBinary.Attrs{"jid": member}}}})
}

// serveGroupNotification sends a companion a group notification about group holding change, as WhatsApp's server
// relays one, from the group, stamped now. Whatsmeow reads the event back off its socket.
func (s *Server) serveGroupNotification(to, group types.JID, change waBinary.Node) error {
	_, transport := s.findCompanionSocket(to)
	if transport == nil {
		return errors.New("the linked companion has no active socket")
	}
	attrs := waBinary.Attrs{"from": group, "type": "w:gp2", "id": "group-" + strconv.FormatInt(time.Now().UnixNano(), 36),
		"t": formatNow()}
	return transport.write(waBinary.Node{Tag: "notification", Attrs: attrs, Content: []waBinary.Node{change}})
}
