package window

import (
	"slices"
	"testing"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

// A WhatsApp group's chat key, as canon.FormatChatKey derives it.
const groupChat = "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6"

const (
	live    = apiv1.WindowKind_WINDOW_KIND_LIVE
	history = apiv1.WindowKind_WINDOW_KIND_HISTORY
	edit    = apiv1.WindowKind_WINDOW_KIND_EDIT
)

// The keys were computed by the server's former TypeScript digest over the same preimage, an independent
// implementation of the canonical JSON, whose kinds were the stored names of api.v1.WindowKind.
func TestDeriveKeyMatchesVectors(t *testing.T) {
	t.Parallel()
	one, two := Source{MessageID: "3EB0A1"}, Source{MessageID: "3EB0A2"}
	cases := []struct {
		name    string
		kind    apiv1.WindowKind
		sources []Source
		key     string
	}{
		{"live window of two messages", live, []Source{one, two},
			"79251e1bfb2b87a32c40e8d6bcf4984870dd497400c982188191ca394a181f05"},
		{"the same messages as history", history, []Source{one, two},
			"7b023ef62c481e230e5554557b8327bb9b15020d99d7bb8558ac7e0dd946d4c4"},
		{"an edit of one message", edit, []Source{{MessageID: "3EB0A1", Revision: "2"}},
			"94277fcfae37cfa9e6c57cd5634d3bcca2414d0d5d59a2130ccd604af144eb60"},
		{"a later edit of the same message", edit, []Source{{MessageID: "3EB0A1", Revision: "3"}},
			"f320d65e4a5e923a1fe40b17f659914c67bc56a0f785ee0f91eef75a61f098e0"},
		{"one part of a message", live, []Source{{MessageID: "3EB0A1", PartID: "1"}},
			"fa72328e55396416ade700984adad273623230baa69950db81655110c6b85c35"},
		{"the same messages in another order", live, []Source{two, one},
			"fc25181f0c2c0d26cd5525f9b1e008c23321acc0d8e42a4d070c136aa0ed78c8"},
		{"empty window", live, nil, "0e02d6ede2e112148e342340cd533a9b5a5cee6e777b74d418b532daecb8c97e"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := DeriveKey(groupChat, tc.kind, tc.sources); got != tc.key {
				t.Errorf("DeriveKey = %s, want %s", got, tc.key)
			}
		})
	}
}

func TestDeriveKeyNamesTheChat(t *testing.T) {
	t.Parallel()
	sources := []Source{{MessageID: "3EB0A1"}}
	other := "1e9c568eb55293109d01478c63655cd3fef8ad76fa5b35f0506b5e03123b029b"
	if DeriveKey(groupChat, live, sources) == DeriveKey(other, live, sources) {
		t.Error("two chats' windows of the same message ids share a key")
	}
}

func TestListSourcesListsEachPartAtItsMessagesRevision(t *testing.T) {
	t.Parallel()
	messages := []*apiv1.WindowMessage{
		{Id: "3EB0A1", Revision: "2", Parts: []*apiv1.WindowPart{{Id: "1"}, {Id: "2"}}},
		{Id: "3EB0A2", Parts: []*apiv1.WindowPart{{}}},
	}
	want := []Source{
		{MessageID: "3EB0A1", PartID: "1", Revision: "2"}, {MessageID: "3EB0A1", PartID: "2", Revision: "2"},
		{MessageID: "3EB0A2"},
	}
	if got := ListSources(messages, ReadUploaded); !slices.Equal(got, want) {
		t.Errorf("ListSources = %+v, want %+v", got, want)
	}
}

func TestCountTokensCountsEachScriptFromAbove(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		text string
		want int
	}{
		"nothing":                 {"", 0},
		"a word":                  {"ok", 1},
		"four ASCII bytes":        {"okay", 1},
		"a sentence":              {"see you at 8 tomorrow", 6},
		"Malay":                   {"jumpa esok", 3},
		"Chinese, a token a char": {"明天见", 3},
		"code-switching":          {"ok 明天", 3},
		"an emoji":                {"👍", 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := CountTokens(tc.text); got != tc.want {
				t.Errorf("CountTokens(%q) = %d, want %d", tc.text, got, tc.want)
			}
		})
	}
}

// The context bundle holds up to ContextMessages messages before the window's first, then each message the window
// quotes that it does not hold, at most one a message: the schema's count for it is the two together.
func TestTheContextHoldsTheMessagesBeforeAndEachQuote(t *testing.T) {
	t.Parallel()
	if got, want := apiv1.UploadWindowRequest_ContextMaxItems,
		ContextMessages+apiv1.UploadWindowRequest_MessagesMaxItems; got != want {
		t.Errorf("the schema bounds the context at %d, want %d", got, want)
	}
}

// The owner's own sender ids are within the cap on a window's participants, as the schema says.
func TestTheOwnersIDsAreWithinTheParticipantsCap(t *testing.T) {
	t.Parallel()
	if got, want := apiv1.UploadWindowRequest_SelfMaxItems, apiv1.UploadWindowRequest_ParticipantsMaxItems; got != want {
		t.Errorf("the schema bounds self at %d, want participants' %d", got, want)
	}
}

// The calls that name a window's messages (DeleteSource and BySources) or carry one's context (Remember) bound them as
// a window does.
func TestTheCallsNamingAWindowsMessagesBoundThemAsAWindowDoes(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ got, want int }{
		"deleted":      {apiv1.DeleteSourceRequest_MessageIdsMaxItems, apiv1.UploadWindowRequest_MessagesMaxItems},
		"sources":      {apiv1.BySourcesRequest_MessageIdsMaxItems, apiv1.UploadWindowRequest_MessagesMaxItems},
		"context":      {apiv1.RememberRequest_ContextMaxItems, apiv1.UploadWindowRequest_ContextMaxItems},
		"participants": {apiv1.RememberRequest_ParticipantsMaxItems, apiv1.UploadWindowRequest_ParticipantsMaxItems},
		"self":         {apiv1.RememberRequest_SelfMaxItems, apiv1.UploadWindowRequest_ParticipantsMaxItems},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if tc.got != tc.want {
				t.Errorf("the schema bounds %s at %d, want a window's %d", name, tc.got, tc.want)
			}
		})
	}
}
