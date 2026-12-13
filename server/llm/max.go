package llm

import apiv1 "telephone.computer/shared/gen/api/v1"

// The memory contract's bounds, which the schema asks of the model and parseExtractAnswer holds each answer to.
const (
	// RefLengthMax bounds every ref the model writes: a call's message, participant and memory refs, and a call id.
	RefLengthMax = 256
	// MemoryBytesMax bounds a memory's content, in UTF-8 bytes.
	MemoryBytesMax         = 8 << 10
	MemorySourcesMax       = 100
	MemorySupersessionsMax = 100
	// MemoriesMax bounds one call's memories: a window's commit holds at most this many.
	MemoriesMax = 128
)

// A suggestion's bounds: the schema asks for the count, and parseReplyOptionsAnswer holds each answer to both.
const (
	// ReplyOptionsMax is how many options one generation asks for (C104), and the most an answer may hold.
	ReplyOptionsMax = 3
	// ReplyOptionTextMax bounds an option, in characters: longer text is malformed, not a reply.
	ReplyOptionTextMax = 4_000
	// ReplyOptionMemoriesMax bounds the memories one option cites, the API's bound on an option's memory ids: the
	// schema asks for no more, and the gateway admits no more.
	ReplyOptionMemoriesMax = apiv1.SuggestionOption_MemoryIdsMaxItems

	// replyOptionTextDecodeMax is the longest option text that still decodes. It is the most an answer can carry, so no
	// option text makes its answer unusable: one past ReplyOptionTextMax is dropped, and the rest of the set kept.
	replyOptionTextDecodeMax = dispatchAnswerMax
	// replyOptionCitedDecodeMax is the most refs an option may list and still decode. It sits far above
	// ReplyOptionMemoriesMax so that a model citing a little past the bound keeps its option, losing only the tail;
	// a list longer than this is no citing at all, and its answer is unusable.
	replyOptionCitedDecodeMax = 1 << 10
)
