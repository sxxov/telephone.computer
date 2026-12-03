package llm

// The memory contract's bounds, which the schema asks of the model and parseExtractAnswer holds each answer to.
const (
	// IDLengthMax bounds every id and ref the model writes.
	IDLengthMax = 256
	// MemoryBytesMax bounds a memory's content, in UTF-8 bytes.
	MemoryBytesMax         = 8 << 10
	MemorySourcesMax       = 100
	MemorySupersessionsMax = 100
	CalendarEntriesMax     = 32
	// MemoriesMax bounds one call's memories: a window's commit holds at most this many.
	MemoriesMax       = 128
	TimeZoneLengthMax = 100
)
