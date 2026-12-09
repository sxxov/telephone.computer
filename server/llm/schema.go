package llm

import (
	"bytes"
	"encoding/json"

	"telephone.computer/shared/sensitive"
)

// The structured outputs' schemas, v1's member for member and in v1's order (server/common/llm/extract-window.ts,
// replyability.ts and suggestions.ts), with the bounds as this package's constants.

func buildIDSchema() schemaObject {
	return schemaObject{{"type", "string"}, {"minLength", 1}, {"maxLength", IDLengthMax}}
}

func buildNullableIDSchema() schemaObject {
	return schemaObject{{"anyOf", []any{buildIDSchema(), schemaObject{{"type", "null"}}}}}
}

func buildCalendarSchema() schemaObject {
	date := schemaObject{{"type", "string"}, {"pattern", datePattern}}
	instant := schemaObject{{"type", "string"}, {"pattern", instantPattern}}
	return schemaObject{{"anyOf", []any{
		buildClosedSchema(schemaObject{
			{"kind", schemaObject{{"type", "string"}, {"enum", []CalendarKind{CalendarDate}}}},
			{"previousEntryId", buildNullableIDSchema()},
			{"fromDate", date},
			{"toDate", date},
		}),
		buildClosedSchema(schemaObject{
			{"kind", schemaObject{{"type", "string"}, {"enum", []CalendarKind{CalendarInstant, CalendarRange}}}},
			{"previousEntryId", buildNullableIDSchema()},
			{"fromAt", instant},
			{"toAt", instant},
			{"timeZone", schemaObject{
				{"type", "string"}, {"minLength", 1}, {"maxLength", TimeZoneLengthMax}, {"pattern", TimeZonePattern},
			}},
			{"timeZoneSourceRefId", buildIDSchema()},
		}),
		buildClosedSchema(schemaObject{
			{"kind", schemaObject{{"type", "string"}, {"enum", []CalendarKind{CalendarCancel}}}},
			{"previousEntryId", buildIDSchema()},
		}),
	}}}
}

func buildExtractSchema() schemaObject {
	memory := buildClosedSchema(schemaObject{
		{"content", schemaObject{{"type", "string"}, {"minLength", 1}, {"maxLength", MemoryBytesMax}}},
		{"sourceRefIds", schemaObject{
			{"type", "array"}, {"items", buildIDSchema()}, {"minItems", 1}, {"maxItems", MemorySourcesMax},
		}},
		// A participant ref; strict outputs make every field required, so no subject is null.
		{"speakerRef", buildIDSchema()},
		{"subjectRef", buildNullableIDSchema()},
		{"supersedesIds", schemaObject{{"type", "array"}, {"items", buildIDSchema()}, {"maxItems", MemorySupersessionsMax}}},
		{"calendar", schemaObject{{"type", "array"}, {"maxItems", CalendarEntriesMax}, {"items", buildCalendarSchema()}}},
	})
	return buildClosedSchema(schemaObject{
		{"memories", schemaObject{{"type", "array"}, {"maxItems", MemoriesMax}, {"items", memory}}},
	})
}

func buildReplyabilitySchema() schemaObject {
	target := buildClosedSchema(schemaObject{
		{"id", schemaObject{{"type", "string"}}},
		{"replyable", schemaObject{{"type", "boolean"}}},
	})
	return buildClosedSchema(schemaObject{{"targets", schemaObject{{"type", "array"}, {"items", target}}}})
}

func buildTextSchema() schemaObject {
	return buildClosedSchema(schemaObject{{"text", schemaObject{{"type", "string"}}}})
}

// buildReplyOptionsSchema asks for exactly ReplyOptionsMax options (C104).
func buildReplyOptionsSchema() schemaObject {
	return buildClosedSchema(schemaObject{{"options", schemaObject{
		{"type", "array"}, {"minItems", ReplyOptionsMax}, {"maxItems", ReplyOptionsMax},
		{"items", buildTextSchema()},
	}}})
}

// schemaObject is a JSON object whose members keep their order: a structured output's answer follows its schema's
// order, so content comes before the fields that cite it, as in v1.
type schemaObject []schemaMember

type schemaMember struct {
	key   string
	value any
}

func (o schemaObject) MarshalJSON() ([]byte, error) {
	var out bytes.Buffer
	out.WriteByte('{')
	for i, m := range o {
		if i > 0 {
			out.WriteByte(',')
		}
		key, err := json.Marshal(m.key)
		if err != nil {
			return nil, sensitive.WrapErr(err)
		}
		value, err := json.Marshal(m.value)
		if err != nil {
			return nil, sensitive.WrapErr(err)
		}
		out.Write(key)
		out.WriteByte(':')
		out.Write(value)
	}
	out.WriteByte('}')
	return out.Bytes(), nil
}

// buildClosedSchema is a strict schema's object: its properties, every one required, and no others.
func buildClosedSchema(properties schemaObject) schemaObject {
	required := make([]string, len(properties))
	for i, p := range properties {
		required[i] = p.key
	}
	return schemaObject{
		{"type", "object"}, {"properties", properties}, {"required", required}, {"additionalProperties", false},
	}
}
