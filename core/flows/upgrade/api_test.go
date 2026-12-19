package upgrade_test

import (
	"fmt"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
)

// describeAPI returns a line for each field of what the app reads through services from what the phone stored: each
// listed chat with its bar and its timeline's newest rows, and a line of the order of the chats and of each timeline,
// since a row's line names it by its key and so holds no place. An account's contacts are the network's to list once
// it connects, so its stored contacts are whatsmeow's rows, which the network's golden holds. It runs in a synctest
// bubble.
func describeAPI(t *testing.T, services corev1.Services) []string {
	var lines []string
	var chats []string
	for _, row := range app.ReadInbox(t, services.Inbox) {
		chat := formatDigest(row.GetKey())
		chats = append(chats, chat)
		lines = appendProto(lines, "inbox "+chat, row)
		// Opening a chat has the Matrix side refresh its history row as the network says now, on a goroutine of its
		// own, so the first snapshot may come before that write or after it. The bar is read once the refresh has
		// written, which every pin computes alike from the network's stored rows (the network's golden holds them).
		app.ReadChat(t, services.Chat, row.GetKey())
		synctest.Wait()
		lines = appendProto(lines, "chat "+chat, app.ReadChat(t, services.Chat, row.GetKey()))
		var messages []string
		for _, message := range app.ReadTimeline(t, services.Chat, row.GetKey()) {
			messages = append(messages, formatDigest(message.GetKey()))
			lines = appendProto(lines, "timeline "+chat+" "+formatDigest(message.GetKey()), message)
		}
		lines = append(lines, "timeline "+chat+" order = "+strings.Join(messages, " "))
	}
	return append(lines, "inbox order = "+strings.Join(chats, " "))
}

// appendProto appends a line for m and one for each field it holds, by its path under path, in field order. A
// message's line names its type, so a message with no field set, such as an empty oneof case, still has one. A field
// with no presence has a line even when zero, so one read back as more than zero, a read chat as unread, shows.
func appendProto(lines []string, path string, m proto.Message) []string {
	return appendProtoMessage(lines, path, m.ProtoReflect())
}

func appendProtoMessage(lines []string, path string, m protoreflect.Message) []string {
	if !m.IsValid() {
		return append(lines, path+" = nil")
	}
	lines = append(lines, path+" = "+string(m.Descriptor().Name()))
	fields := m.Descriptor().Fields()
	for i := range fields.Len() {
		field := fields.Get(i)
		if !m.Has(field) && (field.HasPresence() || field.IsList() || field.IsMap()) {
			continue
		}
		at := path + "." + string(field.Name())
		switch value := m.Get(field); {
		case field.IsList():
			for j := range value.List().Len() {
				lines = appendProtoValue(lines, fmt.Sprintf("%s[%d]", at, j), field, value.List().Get(j))
			}
		case field.IsMap():
			entries := map[string]protoreflect.Value{}
			value.Map().Range(func(key protoreflect.MapKey, value protoreflect.Value) bool {
				entries[key.String()] = value
				return true
			})
			for _, key := range sortKeys(entries) {
				lines = appendProtoValue(lines, at+"["+formatDigest(key)+"]", field.MapValue(), entries[key])
			}
		default:
			lines = appendProtoValue(lines, at, field, value)
		}
	}
	return lines
}

func appendProtoValue(lines []string, path string, field protoreflect.FieldDescriptor, value protoreflect.Value,
) []string {
	var shown string
	switch field.Kind() {
	case protoreflect.MessageKind, protoreflect.GroupKind:
		return appendProtoMessage(lines, path, value.Message())
	case protoreflect.StringKind:
		shown = formatDigest(value.String())
	case protoreflect.BytesKind:
		shown = formatDigest(string(value.Bytes()))
	case protoreflect.EnumKind:
		shown = strconv.Itoa(int(value.Enum()))
		if name := field.Enum().Values().ByNumber(value.Enum()); name != nil {
			shown = string(name.Name())
		}
	case protoreflect.BoolKind, protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Uint32Kind,
		protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Uint64Kind, protoreflect.Sfixed32Kind,
		protoreflect.Fixed32Kind, protoreflect.FloatKind, protoreflect.Sfixed64Kind, protoreflect.Fixed64Kind,
		protoreflect.DoubleKind:
		shown = fmt.Sprint(value.Interface())
	}
	return append(lines, path+" = "+shown)
}
