package window

import "testing"

// A WhatsApp group's chat key, as chatkey.Of derives it.
const groupChat = "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6"

// The keys were computed by the server's former TypeScript digest over the same preimage, an independent
// implementation of the canonical JSON.
func TestKeyMatchesVectors(t *testing.T) {
	one, two := Source{MessageID: "3EB0A1"}, Source{MessageID: "3EB0A2"}
	cases := []struct {
		name    string
		kind    Kind
		sources []Source
		key     string
	}{
		{"live window of two messages", Live, []Source{one, two}, "79251e1bfb2b87a32c40e8d6bcf4984870dd497400c982188191ca394a181f05"},
		{"the same messages as history", History, []Source{one, two}, "7b023ef62c481e230e5554557b8327bb9b15020d99d7bb8558ac7e0dd946d4c4"},
		{
			"an edit of one message", Edit, []Source{{MessageID: "3EB0A1", Revision: "2"}},
			"94277fcfae37cfa9e6c57cd5634d3bcca2414d0d5d59a2130ccd604af144eb60",
		},
		{
			"a later edit of the same message", Edit, []Source{{MessageID: "3EB0A1", Revision: "3"}},
			"f320d65e4a5e923a1fe40b17f659914c67bc56a0f785ee0f91eef75a61f098e0",
		},
		{
			"one part of a message", Live, []Source{{MessageID: "3EB0A1", PartID: "1"}},
			"fa72328e55396416ade700984adad273623230baa69950db81655110c6b85c35",
		},
		{
			"the same messages in another order", Live, []Source{two, one},
			"fc25181f0c2c0d26cd5525f9b1e008c23321acc0d8e42a4d070c136aa0ed78c8",
		},
		{"empty window", Live, nil, "0e02d6ede2e112148e342340cd533a9b5a5cee6e777b74d418b532daecb8c97e"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Key(groupChat, tc.kind, tc.sources); got != tc.key {
				t.Errorf("Key = %s, want %s", got, tc.key)
			}
		})
	}
}

func TestKeyNamesTheChat(t *testing.T) {
	sources := []Source{{MessageID: "3EB0A1"}}
	other := "1e9c568eb55293109d01478c63655cd3fef8ad76fa5b35f0506b5e03123b029b"
	if Key(groupChat, Live, sources) == Key(other, Live, sources) {
		t.Error("two chats' windows of the same message ids share a key")
	}
}
