package upgrade_test

import (
	"encoding/json"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-whatsapp/pkg/connector/wadb"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/util/dbutil"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	bridgedb "maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/core/networks/whatsapp"
	corestore "telephone.computer/core/store"
)

// messagesRead bounds the messages read of a chat. A chat holding as many fails the read, since the rest went unread.
const messagesRead = 1000

// describeNetworkFile returns a line for each field of each row the network's file holds that the core reads, as
// bridgev2, mautrix-whatsapp and whatsmeow read it through their own queries, which decode the JSON columns too. The
// queries are the ones the pins of every fixture and the current pins share; each store's own scan is the reader
// under test, so no line comes from SQL of ours.
func describeNetworkFile(t *testing.T, path string) []string {
	db := openNetworkFile(t, path)
	ctx := t.Context()
	bridge := bridgedb.New("", whatsapp.New().Connector.GetDBMetaTypes(), db)
	var lines []string
	users, err := bridge.User.GetAll(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, user := range users {
		logins, err := bridge.UserLogin.GetAllForUser(ctx, user.MXID)
		if err != nil {
			t.Fatal(err)
		}
		for _, login := range logins {
			lines = appendStored(lines, "login "+formatDigest(string(login.ID)), reflect.ValueOf(login))
			chats, err := bridge.UserPortal.GetAllForLogin(ctx, login)
			if err != nil {
				t.Fatal(err)
			}
			for _, chat := range chats {
				lines = appendStored(lines, "user portal "+formatPortalKey(chat.Portal), reflect.ValueOf(chat))
			}
		}
	}
	portals, err := bridge.Portal.GetAll(ctx)
	if err != nil {
		t.Fatal(err)
	}
	ghosts := map[networkid.UserID]bool{}
	conversations := wadb.New("", db, zerolog.Nop())
	for _, portal := range portals {
		key := formatPortalKey(portal.PortalKey)
		lines = appendStored(lines, "portal "+key, reflect.ValueOf(portal))
		ghosts[portal.OtherUserID] = true
		messages, err := bridge.Message.GetLastNInPortal(ctx, portal.PortalKey, messagesRead)
		if err != nil || len(messages) == messagesRead {
			t.Fatalf("the messages of portal %s were not all read: %d, %v", key, len(messages), err)
		}
		reacted := map[networkid.MessageID]bool{}
		for _, message := range messages {
			at := "message " + key + " " + formatDigest(string(message.ID)) + " " + formatDigest(string(message.PartID))
			lines = appendStored(lines, at, reflect.ValueOf(message))
			ghosts[message.SenderID] = true
			if reacted[message.ID] {
				continue
			}
			reacted[message.ID] = true
			reactions, err := bridge.Reaction.GetAllToMessage(ctx, portal.Receiver, message.ID)
			if err != nil {
				t.Fatal(err)
			}
			for _, reaction := range reactions {
				lines = appendStored(lines, "reaction "+key+" "+formatDigest(string(message.ID))+" "+
					formatDigest(string(reaction.SenderID))+" "+formatDigest(string(reaction.EmojiID)),
					reflect.ValueOf(reaction))
				ghosts[reaction.SenderID] = true
			}
		}
		task, err := bridge.BackfillTask.GetNextForPortal(ctx, portal.PortalKey, true)
		if err != nil {
			t.Fatal(err)
		}
		lines = appendStored(lines, "backfill "+key, reflect.ValueOf(task))
		chat, err := waid.ParsePortalID(portal.ID)
		if err != nil {
			t.Fatal(err)
		}
		conversation, err := conversations.Conversation.Get(ctx, portal.Receiver, chat)
		if err != nil {
			t.Fatal(err)
		}
		lines = appendStored(lines, "conversation "+key, reflect.ValueOf(conversation))
	}
	delete(ghosts, "")
	for _, id := range slices.Sorted(maps.Keys(ghosts)) {
		ghost, err := bridge.Ghost.GetByID(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		lines = appendStored(lines, "ghost "+formatDigest(string(id)), reflect.ValueOf(ghost))
	}
	return appendDevices(t, lines, sqlstore.NewWithWrappedDB(db, nil), portals)
}

// appendDevices appends the lines of each device whatsmeow keeps: its keys and identity, its contacts, its app state
// versions, how many prekeys it uploaded, and the settings of each chat a portal names.
func appendDevices(t *testing.T, lines []string, devices *sqlstore.Container, portals []*bridgedb.Portal) []string {
	ctx := t.Context()
	all, err := devices.GetAllDevices(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, device := range all {
		at := "device " + formatDigest(device.ID.String())
		lines = appendDevice(lines, at, device)
		contacts, err := device.Contacts.GetAllContacts(ctx)
		if err != nil {
			t.Fatal(err)
		}
		byJID := map[string]types.ContactInfo{}
		for jid, contact := range contacts {
			byJID[jid.String()] = contact
		}
		for _, jid := range sortKeys(byJID) {
			lines = appendStored(lines, at+" contact "+formatDigest(jid), reflect.ValueOf(byJID[jid]))
		}
		for _, name := range appstate.AllPatchNames {
			version, hash, err := device.AppState.GetAppStateVersion(ctx, string(name))
			if err != nil {
				t.Fatal(err)
			}
			lines = append(lines, fmt.Sprintf("%s app state %s = %d %s", at, name, version, formatDigest(string(hash[:]))))
		}
		uploaded, err := device.PreKeys.UploadedPreKeyCount(ctx)
		if err != nil {
			t.Fatal(err)
		}
		lines = append(lines, fmt.Sprintf("%s prekeys uploaded = %d", at, uploaded))
		for _, portal := range portals {
			chat, err := waid.ParsePortalID(portal.ID)
			if err != nil {
				t.Fatal(err)
			}
			settings, err := device.ChatSettings.GetChatSettings(ctx, chat)
			if err != nil {
				t.Fatal(err)
			}
			lines = appendStored(lines, at+" chat settings "+formatPortalKey(portal.PortalKey), reflect.ValueOf(settings))
		}
	}
	return lines
}

// appendDevice appends the lines of a device's own row. A device holds handles to each of whatsmeow's stores besides,
// which are the database's, not the row's, so its fields are named here.
func appendDevice(lines []string, path string, device *store.Device) []string {
	for _, field := range []struct {
		name  string
		value any
	}{
		{"ID", device.ID}, {"LID", device.LID}, {"RegistrationID", device.RegistrationID},
		{"NoiseKey", device.NoiseKey}, {"IdentityKey", device.IdentityKey}, {"SignedPreKey", device.SignedPreKey},
		{"AdvSecretKey", device.AdvSecretKey}, {"Account", device.Account}, {"Platform", device.Platform},
		{"BusinessName", device.BusinessName}, {"PushName", device.PushName},
		{"LIDMigrationTimestamp", device.LIDMigrationTimestamp}, {"FacebookUUID", device.FacebookUUID},
		{"Initialized", device.Initialized},
	} {
		lines = appendStored(lines, path+"."+field.name, reflect.ValueOf(field.value))
	}
	return lines
}

// appendStored appends a line for each value value holds, by its path under path: each exported field of a struct,
// each element of a list and each entry of a map, down to the scalars. A string or bytes shows as its digest, so no
// line holds what a row's text says. A nil shows as nil; an empty list or map holds nothing, so one read back as nil
// matches.
func appendStored(lines []string, path string, value reflect.Value) []string {
	if !value.IsValid() {
		return append(lines, path+" = nil")
	}
	if value.CanInterface() {
		switch stored := value.Interface().(type) {
		case time.Time:
			if stored.IsZero() {
				return append(lines, path+" = zero time")
			}
			return append(lines, fmt.Sprintf("%s = %d", path, stored.UnixNano()))
		case time.Duration:
			return append(lines, path+" = "+stored.String())
		case json.RawMessage:
			return append(lines, path+" = "+formatDigest(string(stored)))
		case bridgedb.CapabilityState:
			// The id is a digest of the room features the connector's code advertises, which bridgev2 sends and
			// saves again at start whenever the connector's capability version moves: no phone stored it.
			lines = appendStored(lines, path+".Source", reflect.ValueOf(stored.Source))
			return appendStored(lines, path+".Flags", reflect.ValueOf(stored.Flags))
		}
	}
	switch value.Kind() {
	case reflect.Invalid, reflect.Chan, reflect.Func, reflect.UnsafePointer:
		// A handle, not a value a row stored.
		return lines
	case reflect.Pointer, reflect.Interface:
		if value.IsNil() {
			return append(lines, path+" = nil")
		}
		return appendStored(lines, path, value.Elem())
	case reflect.Struct:
		for i := range value.NumField() {
			if field := value.Type().Field(i); field.IsExported() {
				lines = appendStored(lines, path+"."+field.Name, value.Field(i))
			}
		}
		return lines
	case reflect.Map:
		entries := map[string]reflect.Value{}
		for iter := value.MapRange(); iter.Next(); {
			entries[fmt.Sprint(iter.Key().Interface())] = iter.Value()
		}
		for _, key := range sortKeys(entries) {
			lines = appendStored(lines, path+"["+formatDigest(key)+"]", entries[key])
		}
		return lines
	case reflect.Slice, reflect.Array:
		if value.Type().Elem().Kind() == reflect.Uint8 {
			if value.Len() == 0 {
				return lines
			}
			stored := make([]byte, value.Len())
			reflect.Copy(reflect.ValueOf(stored), value)
			return append(lines, path+" = "+formatDigest(string(stored)))
		}
		for i := range value.Len() {
			lines = appendStored(lines, fmt.Sprintf("%s[%d]", path, i), value.Index(i))
		}
		return lines
	case reflect.String:
		return append(lines, path+" = "+formatDigest(value.String()))
	case reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64, reflect.Uint,
		reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr, reflect.Float32,
		reflect.Float64, reflect.Complex64, reflect.Complex128:
		return append(lines, fmt.Sprintf("%s = %v", path, value))
	}
	return lines
}

// formatPortalKey names a portal by the digests of its id and of the login it is split for.
func formatPortalKey(key networkid.PortalKey) string {
	return formatDigest(string(key.ID)) + " " + formatDigest(string(key.Receiver))
}

// openNetworkFile opens the network's file at path as the app does, on a handle the test closes.
func openNetworkFile(t *testing.T, path string) *dbutil.Database {
	sqlite, err := corestore.OpenNetwork(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := sqlite.Close(); err != nil {
			t.Error(err)
		}
	})
	db, err := dbutil.NewWithDB(sqlite, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	return db
}
