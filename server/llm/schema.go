package llm

// The structured outputs' schemas, v1's member for member and in v1's order (server/common/llm/extract-window.ts and
// replyability.ts), with the bounds as this package's constants.

func idSchema() object {
	return object{{"type", "string"}, {"minLength", 1}, {"maxLength", IDLengthMax}}
}

func nullableIDSchema() object {
	return object{{"anyOf", []any{idSchema(), object{{"type", "null"}}}}}
}

func calendarSchema() object {
	date := object{{"type", "string"}, {"pattern", datePattern}}
	instant := object{{"type", "string"}, {"pattern", instantPattern}}
	return object{{"anyOf", []any{
		closedObject(object{
			{"kind", object{{"type", "string"}, {"enum", []CalendarKind{CalendarDate}}}},
			{"previousEntryId", nullableIDSchema()},
			{"fromDate", date},
			{"toDate", date},
		}),
		closedObject(object{
			{"kind", object{{"type", "string"}, {"enum", []CalendarKind{CalendarInstant, CalendarRange}}}},
			{"previousEntryId", nullableIDSchema()},
			{"fromAt", instant},
			{"toAt", instant},
			{"timeZone", object{
				{"type", "string"}, {"minLength", 1}, {"maxLength", TimeZoneLengthMax}, {"pattern", TimeZonePattern},
			}},
			{"timeZoneSourceRefId", idSchema()},
		}),
		closedObject(object{
			{"kind", object{{"type", "string"}, {"enum", []CalendarKind{CalendarCancel}}}},
			{"previousEntryId", idSchema()},
		}),
	}}}
}

func extractSchema() object {
	memory := closedObject(object{
		{"content", object{{"type", "string"}, {"minLength", 1}, {"maxLength", MemoryBytesMax}}},
		{"sourceRefIds", object{
			{"type", "array"}, {"items", idSchema()}, {"minItems", 1}, {"maxItems", MemorySourcesMax},
		}},
		// A participant ref; strict outputs make every field required, so no subject is null.
		{"speakerRef", idSchema()},
		{"subjectRef", nullableIDSchema()},
		{"supersedesIds", object{{"type", "array"}, {"items", idSchema()}, {"maxItems", MemorySupersessionsMax}}},
		{"calendar", object{{"type", "array"}, {"maxItems", CalendarEntriesMax}, {"items", calendarSchema()}}},
	})
	return closedObject(object{
		{"memories", object{{"type", "array"}, {"maxItems", MemoriesMax}, {"items", memory}}},
	})
}

func replyabilitySchema() object {
	target := closedObject(object{
		{"id", object{{"type", "string"}}},
		{"replyable", object{{"type", "boolean"}}},
	})
	return closedObject(object{{"targets", object{{"type", "array"}, {"items", target}}}})
}
