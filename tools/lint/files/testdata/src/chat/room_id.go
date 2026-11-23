package chat

import "fmt"

// RoomID carries both words, and its methods carry them through their receiver.
type RoomID string

func (r RoomID) Validate() bool { return r != "" }

// ParseRoomIDs carries them in the plural.
func ParseRoomIDs(text string) []RoomID { return []RoomID{RoomID(trim(text))} }

// New carries its result's words, as a constructor names what it makes.
func New() RoomID { return "" }

func NewMember() *member { return &member{} } // want `NewMember does not carry "room" and "id" of room_id.go`

// String is named by fmt, so the file of its receiver's other methods holds it.
func (m member) String() string { return fmt.Sprint(m.name) }

func (m member) Kick() {} // want `Kick does not carry "room" and "id" of room_id.go`

// RoomIDKind's members follow their type, which this file declares.
type RoomIDKind int

const (
	Direct RoomIDKind = iota
	Group
)

// Their type is declared elsewhere, so they carry its words, which miss this file's.
const (
	Listed Status = iota // want `Listed does not carry "room" and "id" of room_id.go`
	Hidden               // want `Hidden does not carry "room" and "id" of room_id.go`
)

// trim is this file's own working: no other file uses it.
func trim(text string) string { return text }

func pad(text string) string { return text } // want `pad does not carry "room" and "id" of room_id.go`

var Rooms = map[RoomID]bool{} // want `Rooms does not carry "id" of room_id.go`

var _ fmt.Stringer = member{}
