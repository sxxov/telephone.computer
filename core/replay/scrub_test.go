package replay

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"testing"
	"time"
	"unicode"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCert"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func scriptName(r rune) string {
	_, name := scriptOf(r)
	return name
}

// Text keeps its length in runes, its script letter by letter, its case,
// spaces and punctuation (so WhatsApp's formatting markers survive), and an
// emoji stays an emoji; no letter of the original is left.
func TestTextBecomesFillerOfTheSameLengthInTheSameScript(t *testing.T) {
	t.Parallel()
	for _, text := range []string{
		"Hello, *world*! _see_ ~you~ ```at 8```", "你好，明天见", "Привет, мир", "مرحبا ١٢٣",
		"नमस्ते दुनिया", "Selamat pagi 🎉👍🏽", "Ünïcödé façade",
	} {
		got := []rune(NewScrubber(testKey, testBase).text(text))
		want := []rune(text)
		if len(got) != len(want) {
			t.Fatalf("%q became %q: a different length", text, string(got))
		}
		for _, word := range strings.FieldsFunc(text, func(r rune) bool { return !unicode.IsLetter(r) }) {
			if len([]rune(word)) > 2 && strings.Contains(string(got), word) {
				t.Errorf("%q: the word %q survived in %q", text, word, string(got))
			}
		}
		for i, r := range want {
			switch {
			case isEmoji(r):
				if got[i] != fillerEmoji {
					t.Errorf("%q: emoji %q became %q", text, r, got[i])
				}
			case isLetterMarkNumber(r):
				if scriptName(got[i]) != scriptName(r) || unicode.IsUpper(got[i]) != unicode.IsUpper(r) {
					t.Errorf("%q: %q became %q, in another script or case", text, r, got[i])
				}
			default:
				if got[i] != r {
					t.Errorf("%q: punctuation %q became %q", text, r, got[i])
				}
			}
		}
	}
}

// Symbols that spell (circled, enclosed and mathematical letters, braille)
// and invisible format characters (tag characters) keep nothing: each
// becomes its category's placeholder or its script's filler, so no rune of
// the original survives but spaces and punctuation.
func TestSymbolsAndFormatCharactersThatSpellKeepNothing(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for _, text := range []string{
		"Ⓜⓔⓔⓣ ⓐⓣ ⓚⓛⓒⓒ", "⠍⠑⠑⠞ ⠍⠑", "hi\U000E0041\U000E004C\U000E0049", "🅹🅾🅷🅽", "𝐉𝐨𝐡𝐧 ①②", "ⓙⓘⓐⓢⓗⓔⓝⓖ",
		"\u202e\u200f\u2066", "\x00\x1b\x7f",
	} {
		for _, write := range []func(string) string{scrubber.text, scrubber.mask} {
			got := []rune(write(text))
			for i, r := range []rune(text) {
				if !keptRune(r) && got[i] == r {
					t.Errorf("%q: %U survived as itself in %q", text, r, string(got))
				}
				if !inMaskAlphabet(got[i]) {
					t.Errorf("%q: wrote %U, outside the alphabet", text, got[i])
				}
			}
		}
	}
}

// A masked name keeps its script and length, and is a keyed choice of that
// script's letters: two names map to two names, the same name to the same.
func TestNamesInOneScriptStayDistinct(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	first, second := scrubber.mask("陈小明"), scrubber.mask("李大伟")
	if first == second || first != scrubber.mask("陈小明") {
		t.Fatalf("陈小明 → %q, 李大伟 → %q: not a stable, distinct mapping", first, second)
	}
	for _, name := range []string{first, second} {
		for _, r := range name {
			if scriptName(r) != "Han" || strings.ContainsRune("陈小明李大伟", r) {
				t.Errorf("%q: %q is not a fresh Han letter", name, r)
			}
		}
	}
}

// A JID keeps its server, agent and device; its user maps, run by run, the
// same written as a string or held as a JID. WhatsApp's own users (status
// broadcast, the server, the "0" account) stay.
func TestJIDsMapTheirUserAndKeepTheRest(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for _, test := range []struct {
		in   string
		kept bool
	}{
		{"status@broadcast", true}, {"s.whatsapp.net", true}, {"0@s.whatsapp.net", true},
		{"60123456789@s.whatsapp.net", false}, {"60123456789.0:12@s.whatsapp.net", false},
		{"123456789012345:3@lid", false}, {"120363025246125486@g.us", false},
		{"60123456789-1600000000@g.us", false}, {"120363144038483540@newsletter", false},
	} {
		jid, err := types.ParseJID(test.in)
		if err != nil {
			t.Fatal(err)
		}
		typed := scrubber.Scrub(jid).(types.JID)
		written := scrubber.str(test.in, field{path: "test", name: "remoteJID", index: -1})
		if parsed, err := types.ParseJID(written); err != nil || parsed != typed {
			t.Errorf("%s: as a JID %s, as a string %s", test.in, typed, written)
		}
		if typed.Server != jid.Server || typed.Device != jid.Device || typed.RawAgent != jid.RawAgent || len(typed.User) != len(jid.User) {
			t.Errorf("%s became %s: the structure changed", test.in, typed)
		}
		if (typed == jid) != test.kept {
			t.Errorf("%s became %s; kept should be %v", test.in, typed, test.kept)
		}
		for _, run := range strings.FieldsFunc(jid.User, func(r rune) bool { return !isASCIIDigit(r) }) {
			if len(run) >= minDigitRun && strings.Contains(typed.String(), run) {
				t.Errorf("%s: the number %s survived in %s", test.in, run, typed)
			}
		}
	}
}

// Text that ends like a JID is not one unless its user is in the JID
// grammar: it is filler, so nothing in it survives.
func TestTextEndingInAServerIsStillText(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for _, text := range []string{
		"联系我 PIN 1234 at Jalan Ampang 12 @s.whatsapp.net", "Selamat pagi Siti, OTP 4821 @g.us",
		"Siti @s.whatsapp.net", "陈小明@s.whatsapp.net", "a.b.c@s.whatsapp.net",
	} {
		if looksLikeJID(text) {
			t.Errorf("%q passes for a JID", text)
		}
		got := scrubber.str(text, field{path: "X.conversation", name: "conversation", index: -1})
		found := tokens(got)
		for _, word := range alphanumericRun.FindAllString(text, -1) {
			if found[word] && !strings.Contains("s whatsapp net g us", word) {
				t.Errorf("%q: %q survived in %q", text, word, got)
			}
		}
	}
}

// An emoji field keeps exactly one emoji; anything else (letters as flags or
// enclosed letters, a keycap, two emoji, a tag sequence that spells) becomes
// the filler emoji.
func TestAnEmojiFieldKeepsExactlyOneEmoji(t *testing.T) {
	t.Parallel()
	tags := func(text string) string {
		out := "\U0001F3F4"
		for _, r := range text {
			out += string(0xE0000 + r)
		}
		return out + "\U000E007F"
	}
	for _, valid := range []string{"👍", "👍🏽", "❤️", "👨\u200d👩\u200d👧\u200d👦", "🇲🇾", tags("gbsct"), "🙃\u200d🔥", "🀄"} {
		if !isOneEmoji(valid) {
			t.Errorf("%q is one emoji", valid)
		}
	}
	for _, invalid := range []string{
		"🇯🇴🇭🇳🇹🇦🇳", "ⒿⓄⒽⓃ", "1️⃣", "👍👍", "a", tags("john"), "😀 ", "👨\u200d👩\u200d👧\u200d👦\u200d👦", "🅹", "\u200d", "❶",
	} {
		if isOneEmoji(invalid) {
			t.Errorf("%q passes for one emoji", invalid)
		}
		reaction := &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Text: proto.String(invalid)}}
		got := NewScrubber(testKey, testBase).Scrub(reaction).(*waE2E.Message).GetReactionMessage().GetText()
		if got != string(fillerEmoji) {
			t.Errorf("reaction %q became %q", invalid, got)
		}
	}
}

// An integer that reads as a real time is rebased whatever its field's
// name, unless the field is a reviewed size; one with an id's name maps; a
// time a signed 32-bit field cannot hold once rebased is zeroed.
func TestIntegersThatReadAsTimesAreRebasedAndIDsMap(t *testing.T) {
	t.Parallel()
	real := time.Date(2025, 6, 1, 12, 0, 0, 0, time.UTC)
	scrubber := NewScrubber(testKey, testBase)
	pinned := scrubber.Scrub(&waHistorySync.Conversation{Pinned: proto.Uint32(uint32(real.Unix()))}).(*waHistorySync.Conversation)
	if want := uint32(Epoch.Add(real.Sub(testBase)).Unix()); pinned.GetPinned() != want {
		t.Errorf("Conversation.pinned %d became %d, not %d", real.Unix(), pinned.GetPinned(), want)
	}
	certificate := scrubber.Scrub(&waCert.NoiseCertificate_Details{
		Expires: proto.Uint64(uint64(real.Unix())), Serial: proto.Uint32(4242),
	}).(*waCert.NoiseCertificate_Details)
	if certificate.GetExpires() == uint64(real.Unix()) || certificate.GetSerial() == 4242 {
		t.Errorf("certificate details kept %d and %d", certificate.GetExpires(), certificate.GetSerial())
	}
	business := scrubber.Scrub(&waE2E.ContextInfo_BusinessMessageForwardInfo{BusinessOwnerJID: proto.String("60123456789@s.whatsapp.net")})
	if strings.Contains(business.(*waE2E.ContextInfo_BusinessMessageForwardInfo).GetBusinessOwnerJID(), "60123456789") {
		t.Error("a business owner JID survived")
	}
	image := scrubber.Scrub(&waE2E.ImageMessage{FileLength: proto.Uint64(1_500_000_000), Height: proto.Uint32(uint32(real.Unix()))}).(*waE2E.ImageMessage)
	if image.GetFileLength() != 1_500_000_000 || image.GetHeight() == uint32(real.Unix()) {
		t.Errorf("a 1.5 GB file's length became %d; a height of a time's size stayed %d", image.GetFileLength(), image.GetHeight())
	}
	if got := scrubber.integer(real.Unix(), field{path: "x.when", name: "when"}, math.MaxInt32); got != 0 {
		t.Errorf("a time in a signed 32-bit field became %d, which cannot be a rebased time", got)
	}
	if first, second := scrubber.integer(100012345678901, field{name: "whatsappBizAcctFbid"}, 1<<63-1),
		scrubber.integer(100012345678901, field{name: "senderFbid"}, 1<<63-1); first == 100012345678901 || first != second {
		t.Errorf("an fbid mapped to %d and %d: not a stable mapping", first, second)
	}
}

// A short user is a number like any other, held as a JID or written as one,
// even as a whole message; only WhatsApp's own account ("0") and status
// broadcast stay.
func TestAShortUserMapsUnlessItIsWhatsAppsOwn(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for _, in := range []string{"4821@s.whatsapp.net", "4821:3@s.whatsapp.net", "4821@lid", "48@g.us"} {
		jid, err := types.ParseJID(in)
		if err != nil {
			t.Fatal(err)
		}
		typed := scrubber.Scrub(jid).(types.JID)
		text := scrubber.Scrub(&waE2E.Message{Conversation: proto.String(in)}).(*waE2E.Message).GetConversation()
		if typed.User == jid.User || text == in {
			t.Errorf("%s became %s as a JID and %q as a message", in, typed, text)
		}
	}
	for _, own := range []types.JID{types.PSAJID, types.StatusBroadcastJID} {
		text := scrubber.Scrub(&waE2E.Message{Conversation: proto.String(own.String())}).(*waE2E.Message).GetConversation()
		if typed := scrubber.Scrub(own).(types.JID); typed != own || text != own.String() {
			t.Errorf("WhatsApp's own %s became %s as a JID and %q as a message", own, typed, text)
		}
	}
}

// A bare server ("bot", "lid", "broadcast") is a JID only in a field named
// for one; anywhere else it is a word like any other, so a message of exactly
// that word is text. A named whatsmeow type (an addressing mode) is a token.
func TestABareServerIsAJIDOnlyInAJIDField(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	text := field{path: "WAWebProtobufsE2E.Message.conversation", name: "conversation", index: -1}
	jidField := field{path: "WAWebProtobufsE2E.ContextInfo.remoteJID", name: "remoteJID", index: -1}
	for _, server := range []string{"bot", "lid", "newsletter", "broadcast", types.DefaultUserServer} {
		got := scrubber.Scrub(&waE2E.Message{Conversation: proto.String(server)}).(*waE2E.Message).GetConversation()
		if rule := classify(text, server); rule != fillText || got == server {
			t.Errorf("a message of exactly %q is %s and became %q", server, rule, got)
		}
		if rule := classify(jidField, server); rule != mapJID {
			t.Errorf("%q in a JID field is %s, not a JID", server, rule)
		}
	}
	checks := newAudit()
	walker{leaf: checks}.value(&types.MessageSource{AddressingMode: types.AddressingModeLID})
	if checks.tokens["types.MessageSource.AddressingMode lid"] != 1 || len(checks.jids) != 0 || len(checks.anomalies) != 0 {
		t.Errorf("the addressing mode lid is not a reviewed token: tokens %v, JIDs %v, anomalies %v", checks.tokens, checks.jids, checks.anomalies)
	}
}

// A payment's amount is content whatever its field is called: Money.value is
// zeroed, its decimal offset stays, and the review flags one that is not
// zero.
func TestAPaymentAmountIsZeroed(t *testing.T) {
	t.Parallel()
	request := &waE2E.Message{RequestPaymentMessage: &waE2E.RequestPaymentMessage{
		Amount: &waE2E.Money{Value: proto.Int64(1234567), Offset: proto.Uint32(1000)},
	}}
	amount := NewScrubber(testKey, testBase).Scrub(request).(*waE2E.Message).GetRequestPaymentMessage().GetAmount()
	if amount.GetValue() != 0 || amount.GetOffset() != 1000 {
		t.Errorf("an amount of 1234.567 became %d with offset %d", amount.GetValue(), amount.GetOffset())
	}
	checks := newAudit()
	walker{leaf: checks}.value(request)
	if len(checks.anomalies) != 1 || !strings.Contains(checks.anomalies[0], "WAWebProtobufsE2E.Money.value: an amount") {
		t.Errorf("the review of an unscrubbed amount found %v", checks.anomalies)
	}
}

// A history message's msgOrderID is the primary phone's message counter
// across all its chats, though its name says id: it is zeroed, however
// large, and the review flags each one that is not zero, as it does any
// zeroed field.
func TestThePhonesMessageCounterIsZeroed(t *testing.T) {
	t.Parallel()
	history := &waHistorySync.HistorySync{Conversations: []*waHistorySync.Conversation{{
		Messages: []*waHistorySync.HistorySyncMsg{{MsgOrderID: proto.Uint64(4821)}, {MsgOrderID: proto.Uint64(math.MaxUint64)}},
	}}}
	scrubbed := NewScrubber(testKey, testBase).Scrub(history).(*waHistorySync.HistorySync)
	for _, message := range scrubbed.GetConversations()[0].GetMessages() {
		if message.GetMsgOrderID() != 0 {
			t.Errorf("a message counter became %d, not 0", message.GetMsgOrderID())
		}
	}
	checks := newAudit()
	walker{leaf: checks}.value(history)
	counter := fieldPath(&waHistorySync.HistorySyncMsg{}, "msgOrderID") + ": an amount, a date part or a counter that is not zero"
	if len(checks.anomalies) != 2 || !strings.HasPrefix(checks.anomalies[0], counter) || !strings.HasPrefix(checks.anomalies[1], counter) {
		t.Errorf("the review of two unscrubbed counters found %v", checks.anomalies)
	}
}

// A phone number ("pn", "senderPn") and a username are ids however their
// field holds them: a string is masked as an id, and an integer maps rather
// than staying as structure.
func TestPhoneNumbersAndUsernamesAreIDs(t *testing.T) {
	t.Parallel()
	for _, name := range []string{"pn", "senderPn", "username", "targetUsername"} {
		if rule := classifyName(name); rule != mapID {
			t.Errorf("a string in %s is %s, not an id", name, rule)
		}
		if rule := integerRule(field{name: name}, 60123456789, 1<<63-1); rule != mapID {
			t.Errorf("60123456789 in %s is %q, not an id", name, rule)
		}
	}
}

// An integer whose field's name does not say what it holds goes by its path. DataSharingContext's intData is a bag
// of integers under string keys, so it can carry an id or a phone number: a nine-digit one maps as an id does. A
// customer's last order and a business's open-hours snapshot are times: each is rebased as createdAt beside it is.
func TestAnIntegerWhoseNameHidesAnIDOrATimeGoesByItsPath(t *testing.T) {
	t.Parallel()
	const planted = 601234567
	scrubber := NewScrubber(testKey, testBase)
	parameters := scrubber.Scrub(&waE2E.ContextInfo_DataSharingContext_Parameters{IntData: proto.Int64(planted)})
	intData := parameters.(*waE2E.ContextInfo_DataSharingContext_Parameters).GetIntData()
	if id := scrubber.integer(planted, field{name: "senderFbid"}, math.MaxInt64); intData != id || id == planted {
		t.Errorf("intData %d became %d, not %d as an id maps", planted, intData, id)
	}
	customer := scrubber.Scrub(&waSyncAction.CustomerDataAction{
		LastOrder: proto.Int64(planted), CreatedAt: proto.Int64(planted),
	}).(*waSyncAction.CustomerDataAction)
	business := scrubber.Scrub(&waE2E.ContextInfo_BusinessInteractionPills_UnauthenticatedBusinessMetadata{
		BusinessIsOpenSnapshotMS: proto.Int64(planted),
	}).(*waE2E.ContextInfo_BusinessInteractionPills_UnauthenticatedBusinessMetadata)
	created := customer.GetCreatedAt()
	if created == planted || customer.GetLastOrder() != created || business.GetBusinessIsOpenSnapshotMS() != created {
		t.Errorf("%d became %d in lastOrder and %d in businessIsOpenSnapshotMS, not %d as in createdAt", planted,
			customer.GetLastOrder(), business.GetBusinessIsOpenSnapshotMS(), created)
	}
}

// Bytes in a fixed-size array are key material like bytes in a slice.
func TestByteArraysAreSecrets(t *testing.T) {
	t.Parallel()
	type holder struct{ Key [32]byte }
	var in holder
	copy(in.Key[:], "a 32-byte key that must not stay")
	out := NewScrubber(testKey, testBase).Scrub(&in).(*holder)
	if out.Key == in.Key || strings.Contains(string(out.Key[:]), "must not stay") {
		t.Fatalf("a [32]byte key survived: %q", out.Key)
	}
}

// An error is recorded as the whatsmeow sentinel it wraps, never by its text; a server error keeps the code whatsmeow
// appends, and only a code a server answers with.
func TestAnErrorIsItsSentinelAndAServerErrorKeepsItsCode(t *testing.T) {
	t.Parallel()
	for _, test := range []struct {
		err  error
		want string
	}{
		{fmt.Errorf("%w %d", whatsmeow.ErrServerReturnedError, 429), "server_error_429"},
		{fmt.Errorf("send: %w", fmt.Errorf("%w %d", whatsmeow.ErrServerReturnedError, 500)), "server_error_500"},
		{whatsmeow.ErrServerReturnedError, "server_error"},
		{fmt.Errorf("%w %d", whatsmeow.ErrServerReturnedError, 60123456789), "server_error"},
		{fmt.Errorf("%w 429", whatsmeow.ErrIQRateOverLimit), "rate_limited"},
		{fmt.Errorf("to 60123456789: %w", context.DeadlineExceeded), "deadline"},
		{errors.New("server returned error 429"), "other"},
		{nil, ""},
	} {
		if got := ErrorKind(test.err); got != test.want {
			t.Errorf("ErrorKind(%v) = %q, want %q", test.err, got, test.want)
		}
	}
}

// The review holds a recording to the reviewed structure list too: an integer of a phone number's length that the
// rules leave as it is passes only in a field the list names, so a field no plant reached cannot carry a number out.
func TestTheReviewFlagsAPhoneSizedNumberOffTheStructureList(t *testing.T) {
	t.Parallel()
	checks := newAudit()
	checks.integer(60190000001, field{path: "WACommon.Mention.length", name: "length"}, math.MaxInt64)
	if len(checks.anomalies) != 0 {
		t.Fatalf("a listed structure field was flagged: %v", checks.anomalies)
	}
	checks.integer(60190000001, field{path: "WACommon.Unlisted.count", name: "count"}, math.MaxInt64)
	checks.integer(-60190000001, field{path: "WACommon.Unlisted.offset", name: "offset"}, math.MaxInt64)
	checks.integer(99999999, field{path: "WACommon.Unlisted.small", name: "small"}, math.MaxInt64)
	if len(checks.anomalies) != 2 || !strings.Contains(checks.anomalies[0], "a phone number's length") {
		t.Errorf("two phone-sized numbers off the list and one shorter gave %v", checks.anomalies)
	}
}
