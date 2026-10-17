package readmodel

import (
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// groupRoom saves a group chat's first message, its portal with the topic and
// timer the bridge kept, its room and its power levels, and returns the
// room's id.
func (fixture readModelFixture) groupRoom(t *testing.T, portal, topic string, timer time.Duration, levels string) string {
	t.Helper()
	fixture.whatsAppPortal(t, portal, "Group", "")
	fixture.exec(t, `UPDATE portal SET topic = ?, disappear_timer = ?, mxid = ? WHERE id = ?`, topic, int64(timer),
		"!"+portal+":"+localmatrix.ServerName, portal)
	fixture.save(t, whatsAppMessage(portal, "m", "wei", "hi", 1))
	roomID := fixture.room(t, portal, "")
	fixture.exec(t, `UPDATE portal SET mxid = ? WHERE id = ?`, roomID, portal)
	if levels != "" {
		fixture.exec(t, `INSERT INTO local_room_state(room_id, event_type, state_key, event_id, content, source_time)
			VALUES (?, 'm.room.power_levels', '', '$levels', ?, '2026-10-01T08:00:00Z')`, roomID, levels)
	}
	return roomID
}

const whatsAppGroupLevels = `{"users":{"@bot:telephone.computer.local":9001,"@ghost_a:telephone.computer.local":75,
	"@owner:telephone.computer.local":50},"events":{"com.beeper.disappearing_timer":50,"m.reaction":0,"m.room.topic":50},
	"events_default":50,"state_default":99}`

func TestReadRoomSettingsReadsTheTopicTheTimerAndWhoMayDoWhat(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.groupRoom(t, "club@g.us", "Sunday lunch plans", 7*24*time.Hour, whatsAppGroupLevels)
	fixture.whatsAppPortal(t, "dm@lid", "", "peer-1")
	fixture.exec(t, `UPDATE portal SET topic = 'WhatsApp private chat' WHERE id = 'dm@lid'`)

	group, err := ReadRoomSettings(fixture.ctx, fixture.readers, "whatsapp", "club@g.us", "owner")
	if err != nil || !group.Found || !group.Group || group.Topic != "Sunday lunch plans" || group.DisappearTimer != 7*24*time.Hour {
		t.Fatalf("group settings = %+v, %v", group, err)
	}
	owner := string(localmatrix.OwnerID)
	if !group.Levels.Known || group.Levels.LevelOf(owner) != AdminLevel || group.Levels.LevelOf("@stranger:x") != 0 ||
		group.Levels.EventLevel("m.room.topic") != AdminLevel || group.Levels.EventLevel("m.reaction") != 0 ||
		group.Levels.EventLevel("m.room.message") != AdminLevel {
		t.Fatalf("power levels = %+v", group.Levels)
	}
	direct, err := ReadRoomSettings(fixture.ctx, fixture.readers, "whatsapp", "dm@lid", "owner")
	if err != nil || !direct.Found || direct.Group || direct.Levels.Known || direct.DisappearTimer != 0 {
		t.Fatalf("direct chat settings = %+v, %v", direct, err)
	}
	missing, err := ReadRoomSettings(fixture.ctx, fixture.readers, "whatsapp", "gone@g.us", "owner")
	if err != nil || missing.Found {
		t.Fatalf("a chat without a portal = %+v, %v", missing, err)
	}
}
