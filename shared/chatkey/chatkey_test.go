package chatkey

import "testing"

// The phone's former Go ChatKey and the server's former TypeScript digest both produced these keys.
func TestOfMatchesTheKeysBothFormerImplementationsAgreedOn(t *testing.T) {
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
			if got := Of(tc.network, tc.accountID, tc.conversationID); got != tc.key {
				t.Errorf("Of = %s, want %s", got, tc.key)
			}
		})
	}
}

// The canonical ids were computed by the server's former TypeScript canonicalChatId.
func TestCanonicalIDSharesOnlyWhatsAppGroups(t *testing.T) {
	const group = "6aa036cebd4335029fde6d9e50674ad6c6533e90127f37b80cd7033af4ab335c"
	cases := []struct {
		name, network, accountID, conversationID, canonical string
	}{
		{"WhatsApp group", "whatsapp", "60123456789", "120363000000000001@g.us", group},
		{"the same WhatsApp group on another account", "whatsapp", "60198765432", "120363000000000001@g.us", group},
		{
			"a WhatsApp direct chat is its chat key", "whatsapp", "60123456789", "60111111111@s.whatsapp.net",
			"1e9c568eb55293109d01478c63655cd3fef8ad76fa5b35f0506b5e03123b029b",
		},
		{
			"a WhatsApp direct chat by LID is its chat key", "whatsapp", "60123456789", "123456789012345@lid",
			"65e715195e0e83ac21a0ae5efb2bcdb71cfe4adf311f1bd5c28e5ea718f8f23e",
		},
		{
			"a Messenger thread is its chat key", "facebook_messenger", "100000000000001", "200000000000003",
			"38e1bfbc008092481966a3b61eb8d380f8ec6eb65206c4797c617d8701194f8c",
		},
		{
			"a group suffix on another network is its chat key", "instagram", "17841400000000001", "x@g.us",
			"57fd2a3aa7c0b0d95384609fc83aa9aedd9431419cb30ad2343a4d65e4d97f85",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := CanonicalID(tc.network, tc.accountID, tc.conversationID); got != tc.canonical {
				t.Errorf("CanonicalID = %s, want %s", got, tc.canonical)
			}
		})
	}
	if Of("whatsapp", "60123456789", "120363000000000001@g.us") == group {
		t.Error("a group's canonical id equals one member's chat key")
	}
}
