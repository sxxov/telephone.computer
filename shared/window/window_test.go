package window

import (
	"slices"
	"testing"
	"time"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

// A WhatsApp group's chat key, as chatkey.Of derives it.
const groupChat = "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6"

const (
	live    = apiv1.WindowKind_WINDOW_KIND_LIVE
	history = apiv1.WindowKind_WINDOW_KIND_HISTORY
	edit    = apiv1.WindowKind_WINDOW_KIND_EDIT
)

// The keys were computed by the server's former TypeScript digest over the same preimage, an independent
// implementation of the canonical JSON, whose kinds were the stored names of api.v1.WindowKind.
func TestKeyMatchesVectors(t *testing.T) {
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
			if got := Key(groupChat, tc.kind, tc.sources); got != tc.key {
				t.Errorf("Key = %s, want %s", got, tc.key)
			}
		})
	}
}

func TestKeyNamesTheChat(t *testing.T) {
	t.Parallel()
	sources := []Source{{MessageID: "3EB0A1"}}
	other := "1e9c568eb55293109d01478c63655cd3fef8ad76fa5b35f0506b5e03123b029b"
	if Key(groupChat, live, sources) == Key(other, live, sources) {
		t.Error("two chats' windows of the same message ids share a key")
	}
}

func TestSourcesAreEachPartAtItsMessagesRevision(t *testing.T) {
	t.Parallel()
	messages := []*apiv1.WindowMessage{
		{Id: "3EB0A1", Revision: "2", Parts: []*apiv1.WindowPart{{Id: "1"}, {Id: "2"}}},
		{Id: "3EB0A2", Parts: []*apiv1.WindowPart{{}}},
	}
	want := []Source{
		{MessageID: "3EB0A1", PartID: "1", Revision: "2"}, {MessageID: "3EB0A1", PartID: "2", Revision: "2"},
		{MessageID: "3EB0A2"},
	}
	if got := Sources(messages, Uploaded); !slices.Equal(got, want) {
		t.Errorf("Sources = %+v, want %+v", got, want)
	}
}

func TestTokensCountsEachScriptFromAbove(t *testing.T) {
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
			if got := Tokens(tc.text); got != tc.want {
				t.Errorf("Tokens(%q) = %d, want %d", tc.text, got, tc.want)
			}
		})
	}
}

// The server API states the window's bounds in its protovalidate rules, which only literals can spell; each is the
// constant here, so the planner and the server's admission bound the same window.
func TestTheAPIsBoundsAreTheWindowsOwn(t *testing.T) {
	t.Parallel()
	request := (&apiv1.UploadWindowRequest{}).ProtoReflect().Descriptor()
	media := (&apiv1.WindowMedia{}).ProtoReflect().Descriptor()
	part := (&apiv1.WindowPart{}).ProtoReflect().Descriptor()
	participant := (&apiv1.Participant{}).ProtoReflect().Descriptor()
	rules := func(md protoreflect.MessageDescriptor, field protoreflect.Name) *validate.FieldRules {
		fd := md.Fields().ByName(field)
		if fd == nil {
			t.Fatalf("%s has no field %s", md.FullName(), field)
		}
		return proto.GetExtension(fd.Options(), validate.E_Field).(*validate.FieldRules)
	}
	for name, tc := range map[string]struct {
		got  uint64
		want int
	}{
		"messages":     {rules(request, "messages").GetRepeated().GetMaxItems(), MessagesMax},
		"context":      {rules(request, "context").GetRepeated().GetMaxItems(), ContextMessages + MessagesMax},
		"participants": {rules(request, "participants").GetRepeated().GetMaxItems(), ParticipantsMax},
		"self":         {rules(request, "self").GetRepeated().GetMaxItems(), ParticipantsMax},
		"media":        {rules(media, "data").GetBytes().GetMaxLen(), MediaBytesMax},
		"text":         {rules(part, "text").GetString().GetMaxLen(), TextMax},
		"name":         {rules(participant, "name").GetString().GetMaxLen(), NameMax},
		"wait":         {uint64(rules(request, "wait_ms").GetUint32().GetLte()), int(WaitMax / time.Millisecond)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if tc.got != uint64(tc.want) {
				t.Errorf("the schema bounds %s at %d, want %d", name, tc.got, tc.want)
			}
		})
	}
}
