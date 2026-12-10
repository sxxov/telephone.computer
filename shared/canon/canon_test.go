package canon

import (
	"slices"
	"testing"
)

// The phone's former Go ChatKey and the server's former TypeScript digest both produced these keys.
func TestFormatChatKeyMatchesTheKeysBothFormerImplementationsAgreedOn(t *testing.T) {
	cases := []struct {
		name, network, accountID, conversationID, key string
	}{
		{
			"plain WhatsApp direct chat", "whatsapp", "60123456789", "60111111111@s.whatsapp.net",
			"1e9c568eb55293109d01478c63655cd3fef8ad76fa5b35f0506b5e03123b029b",
		},
		{
			"WhatsApp group", "whatsapp", "60123456789", "120363000000000001@g.us",
			"761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6",
		},
		{
			"Messenger thread", "facebook_messenger", "100000000000001", "200000000000003",
			"38e1bfbc008092481966a3b61eb8d380f8ec6eb65206c4797c617d8701194f8c",
		},
		{
			"Instagram thread", "instagram", "17841400000000001", "340282366841710300949128000000000001",
			"1245565d6a2958e423d31a35f8ca1d796647cf34e67bf59c3b0494cbbb11cbdc",
		},
		{
			"quote and backslash", "whatsapp", "acct\"one\\", "conv\\\"two",
			"2bc7ef6175bdba93bd83a9fc350bd2c301cbac294ed87fc386d3f6d353e4fc1c",
		},
		{
			"control characters", "instagram", "a\b\f\n\r\tz", "\x00\x01\x1f\x7f",
			"933ef6429e6242004b3bcf96f854f1a230551e564068d4da1bc0a72a3ab5e4be",
		},
		{
			"non-ASCII and astral", "facebook_messenger", "Malay é 中文", "😀 thread \u2028\u2029",
			"09fd58fcf537dfad49e251d8abadac7b380b0e5d06144353b8290776ee5e3996",
		},
		{
			"HTML-sensitive characters", "whatsapp", "<script>&amp;", "a>b<c&d",
			"4bb9db5f776401db5bd25397f6cac56eacc64b633a8009a12999745698964c18",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := FormatChatKey(tc.network, tc.accountID, tc.conversationID); got != tc.key {
				t.Errorf("FormatChatKey = %s, want %s", got, tc.key)
			}
		})
	}
}

// The canonical ids of WhatsApp groups and direct chats were computed by the server's former TypeScript
// canonicalChatId, which shared only WhatsApp groups, so their ids stay. WhatsApp's package shares a Channel (an
// @newsletter chat) too, as mautrix-whatsapp keys one, where the former code kept it its chat key. A direct chat's LID
// re-ID keeps its old room, and so its chat key, as a chat of its own.
func TestCanonicalIDSharesOnlyChatsItsNetworkCallsShared(t *testing.T) {
	t.Parallel()
	const group = "6aa036cebd4335029fde6d9e50674ad6c6533e90127f37b80cd7033af4ab335c"
	// sha256 of "canonical_chat.v1", a NUL, then ["whatsapp",null,"120363000000000002@newsletter"].
	const channel = "b1b5a90cdeaffd89108584550e94e21910109007d646f1ec30479ba15a553280"
	cases := []struct {
		name, network, accountID, conversationID string
		shared                                   bool
		canonical                                string
	}{
		{"WhatsApp group", "whatsapp", "60123456789", "120363000000000001@g.us", true, group},
		{
			"the same WhatsApp group on another account", "whatsapp", "60198765432", "120363000000000001@g.us", true,
			group,
		},
		{"a WhatsApp Channel", "whatsapp", "60123456789", "120363000000000002@newsletter", true, channel},
		{
			"the same WhatsApp Channel on another account", "whatsapp", "60198765432", "120363000000000002@newsletter",
			true, channel,
		},
		{
			"a WhatsApp direct chat is its chat key", "whatsapp", "60123456789", "60111111111@s.whatsapp.net", false,
			"1e9c568eb55293109d01478c63655cd3fef8ad76fa5b35f0506b5e03123b029b",
		},
		{
			"a WhatsApp direct chat by LID is its chat key", "whatsapp", "60123456789", "123456789012345@lid", false,
			"65e715195e0e83ac21a0ae5efb2bcdb71cfe4adf311f1bd5c28e5ea718f8f23e",
		},
		{
			"a Messenger direct thread is its chat key", "facebook_messenger", "100000000000001", "200000000000003",
			false, "38e1bfbc008092481966a3b61eb8d380f8ec6eb65206c4797c617d8701194f8c",
		},
		{
			// The shared bit is the network package's fact, never read here from the id's shape.
			"a chat its network calls unshared is its chat key, whatever its id", "whatsapp", "60123456789",
			"120363000000000001@g.us",
			false, "761be09ba247188ea422c78cad02893427589f8fde428069c8e14d6640572cb6",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := FormatCanonicalID(tc.network, tc.accountID, tc.conversationID, tc.shared); got != tc.canonical {
				t.Errorf("FormatCanonicalID = %s, want %s", got, tc.canonical)
			}
		})
	}
}

// An account key is one account's own: the same for that account on each call, and no other account's, no other
// network's and no chat key.
func TestAnAccountKeyNamesOneAccountOnOneNetwork(t *testing.T) {
	t.Parallel()
	// sha256 of "account_key.v1", a NUL, then ["whatsapp","60123456789"].
	const pinned = "7d687833f234bec70ad92f1749d3e60fe6e1dca81aa115ea71e7f53cd90adbaa"
	key := FormatAccountKey("whatsapp", "60123456789")
	for name, tc := range map[string]struct {
		other string
		same  bool
	}{
		"the digest of its network and account":     {other: pinned, same: true},
		"the same account again, as after a relink": {other: FormatAccountKey("whatsapp", "60123456789"), same: true},
		"another account on the network":            {other: FormatAccountKey("whatsapp", "60198765432")},
		"the same account id on another network":    {other: FormatAccountKey("instagram", "60123456789")},
		"a chat key of the same ids":                {other: FormatChatKey("whatsapp", "60123456789", "")},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if (key == tc.other) != tc.same {
				t.Errorf("AccountKey = %s, and %s: same %t, want %t", key, tc.other, key == tc.other, tc.same)
			}
		})
	}
}

// An account key finds the one id of its network that it names, and none on another network.
func TestAnAccountKeyFindsTheIDItNames(t *testing.T) {
	t.Parallel()
	ids := slices.Values([]string{"60123456789", "60198765432"})
	for name, tc := range map[string]struct {
		network, key, want string
	}{
		"the second id":                   {"whatsapp", FormatAccountKey("whatsapp", "60198765432"), "60198765432"},
		"an id the list lacks":            {"whatsapp", FormatAccountKey("whatsapp", "60100000000"), ""},
		"the id's key on another network": {"whatsapp", FormatAccountKey("instagram", "60123456789"), ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			found, ok := FindAccountID(tc.network, tc.key, ids)
			if found != tc.want || ok != (tc.want != "") {
				t.Errorf("FindAccountID = %q, %t; want %q", found, ok, tc.want)
			}
		})
	}
}

// A shared portal on any network is named alike on every member's account, and by no member's chat key.
func TestASharedPortalIsNamedAlikeOnEveryAccount(t *testing.T) {
	t.Parallel()
	const network, thread = "facebook_messenger", "300000000000005"
	one := FormatCanonicalID(network, "100000000000001", thread, true)
	other := FormatCanonicalID(network, "100000000000002", thread, true)
	if one != other {
		t.Errorf("one shared thread has canonical ids %s and %s on two accounts", one, other)
	}
	if one == FormatChatKey(network, "100000000000001", thread) || one == FormatChatKey(network, "100000000000002", thread) {
		t.Error("a shared thread's canonical id equals one member's chat key")
	}
	if one == FormatCanonicalID("instagram", "100000000000001", thread, true) {
		t.Error("one thread id on two networks has one canonical id")
	}
}
