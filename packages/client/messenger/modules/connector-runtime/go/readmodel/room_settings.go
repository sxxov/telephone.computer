package readmodel

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"maunium.net/go/mautrix/event"
	"telephone.computer/connector-runtime/localmatrix"
)

// PowerLevels is a room's Matrix power levels as the bridge saved them: who
// may do what in a group, in the levels the connector chose (WhatsApp uses 50
// for an admin and 75 for the group's creator).
type PowerLevels struct {
	// Known is false when the bridge saved no power levels for the room.
	Known bool
	// Users holds the explicit levels by Matrix user id.
	Users        map[string]int
	UsersDefault int
	// EventsDefault is the level that sending a message takes.
	EventsDefault int
	// Events holds the levels of single event types.
	Events map[string]int
}

// AdminLevel is the lowest power level that counts as a group admin.
const AdminLevel = 50

// LevelOf is a user's power level.
func (levels PowerLevels) LevelOf(userID string) int {
	if level, ok := levels.Users[userID]; ok {
		return level
	}
	return levels.UsersDefault
}

// EventLevel is the level a kind of event takes: its own, else the room's
// default for events.
func (levels PowerLevels) EventLevel(eventType string) int {
	if level, ok := levels.Events[eventType]; ok {
		return level
	}
	return levels.EventsDefault
}

// RoomSettings is what the bridge saved of one chat: whether it is a group,
// its description and disappearing-messages timer, and who may do what.
type RoomSettings struct {
	// Found is false for a chat the bridge has no portal for.
	Found bool
	// Group is a saved portal that is not a direct chat.
	Group bool
	// Topic is the group's description; a direct chat's is the bridge's own
	// placeholder, which the caller must not show.
	Topic string
	// DisappearTimer is the timer messages disappear after; zero is off.
	DisappearTimer time.Duration
	RoomID         string
	Levels         PowerLevels
}

type powerLevelsContent struct {
	Users         map[string]int `json:"users"`
	UsersDefault  int            `json:"users_default"`
	EventsDefault int            `json:"events_default"`
	Events        map[string]int `json:"events"`
}

// ReadRoomSettings reads one chat's portal row and its power levels. The
// chat is named as the bridge names it: the portal id and the account that
// receives it.
func ReadRoomSettings(ctx context.Context, db *sql.DB, network, portalID, receiverID string) (RoomSettings, error) {
	var settings RoomSettings
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		var roomType string
		var timer int64
		err := txn.QueryRowContext(ctx, `SELECT p.topic, COALESCE(p.disappear_timer, 0), p.room_type, COALESCE(p.mxid, '')
			FROM portal AS p WHERE p.bridge_id = ? AND p.id = ? AND p.receiver = ?`,
			localmatrix.BridgeID(network), portalID, receiverID).Scan(&settings.Topic, &timer, &roomType, &settings.RoomID)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read chat settings: %w", err)
		}
		settings.Found, settings.Group = true, roomType != "dm"
		settings.DisappearTimer = time.Duration(timer)
		settings.Levels, err = readPowerLevels(ctx, txn, settings.RoomID)
		return err
	})
	return settings, err
}

func readPowerLevels(ctx context.Context, txn *sql.Tx, roomID string) (PowerLevels, error) {
	if roomID == "" {
		return PowerLevels{}, nil
	}
	var raw string
	err := txn.QueryRowContext(ctx, `SELECT content FROM local_room_state
		WHERE room_id = ? AND event_type = ? AND state_key = ''`, roomID, event.StatePowerLevels.Type).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return PowerLevels{}, nil
	}
	if err != nil {
		return PowerLevels{}, fmt.Errorf("read room power levels: %w", err)
	}
	var content powerLevelsContent
	if err := json.Unmarshal([]byte(raw), &content); err != nil {
		return PowerLevels{}, fmt.Errorf("decode room power levels: %w", err)
	}
	return PowerLevels{Known: true, Users: content.Users, UsersDefault: content.UsersDefault,
		EventsDefault: content.EventsDefault, Events: content.Events}, nil
}
