package llm

// The memory contract's bounds, which the schema asks of the model and parseExtract holds each answer to.
const (
	// IDLengthMax bounds every id and ref the model writes.
	IDLengthMax = 256
	// MemoryBytesMax bounds a memory's content, in UTF-8 bytes.
	MemoryBytesMax = 8 << 10
	// MemorySourcesMax bounds a memory's citations.
	MemorySourcesMax = 100
	// MemorySupersessionsMax bounds the prior memories one memory replaces.
	MemorySupersessionsMax = 100
	// CalendarEntriesMax bounds a memory's calendar entries.
	CalendarEntriesMax = 32
	// MemoriesMax bounds one call's memories: a window's commit holds at most this many.
	MemoriesMax = 128
	// TimeZoneLengthMax bounds a calendar entry's zone.
	TimeZoneLengthMax = 100
)
