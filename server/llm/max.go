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

// A suggestion's bounds: the schema asks for the count, and parseReplyOptionsAnswer holds each answer to both.
const (
	// ReplyOptionsMax is how many options one generation asks for (C104), and the most an answer may hold.
	ReplyOptionsMax = 3
	// ReplyOptionTextMax bounds an option, in characters: longer text is malformed, not a reply.
	ReplyOptionTextMax = 4_000
)
