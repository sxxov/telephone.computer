package replay

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"math"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	"telephone.computer/core/harness/golden"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCert"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"
)

func formatScriptName(r rune) string {
	_, name := findScript(r)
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
		got := []rune(NewScrubber(testKey, testBase).mapText(text))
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
				if formatScriptName(got[i]) != formatScriptName(r) || unicode.IsUpper(got[i]) != unicode.IsUpper(r) {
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
		for _, write := range []func(string) string{scrubber.mapText, scrubber.mask} {
			got := []rune(write(text))
			for i, r := range []rune(text) {
				if !isKeptRune(r) && got[i] == r {
					t.Errorf("%q: %U survived as itself in %q", text, r, string(got))
				}
				if !isInMaskAlphabet(got[i]) {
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
			if formatScriptName(r) != "Han" || strings.ContainsRune("陈小明李大伟", r) {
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
		written := scrubber.visitString(test.in, field{path: "test", name: "remoteJID", index: -1})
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
		got := scrubber.visitString(text, field{path: "X.conversation", name: "conversation", index: -1})
		found := listTokens(got)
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
	if got := scrubber.visitInteger(real.Unix(), field{path: "x.when", name: "when"}, math.MaxInt32); got != 0 {
		t.Errorf("a time in a signed 32-bit field became %d, which cannot be a rebased time", got)
	}
	if first, second := scrubber.visitInteger(100012345678901, field{name: "whatsappBizAcctFbid"}, 1<<63-1),
		scrubber.visitInteger(100012345678901, field{name: "senderFbid"}, 1<<63-1); first == 100012345678901 || first != second {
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
	valueWalk{leaf: checks}.walkValue(&types.MessageSource{AddressingMode: types.AddressingModeLID})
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
	valueWalk{leaf: checks}.walkValue(request)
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
	valueWalk{leaf: checks}.walkValue(history)
	counter := formatFieldPath(&waHistorySync.HistorySyncMsg{}, "msgOrderID") + ": an amount, a date part or a counter that is not zero"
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
		if rule := classifyInteger(field{name: name}, 60123456789, 1<<63-1); rule != mapID {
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
	if id := scrubber.visitInteger(planted, field{name: "senderFbid"}, math.MaxInt64); intData != id || id == planted {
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
		if got := ClassifyError(test.err); got != test.want {
			t.Errorf("ErrorKind(%v) = %q, want %q", test.err, got, test.want)
		}
	}
}

// The review holds a recording to the reviewed structure list too: an integer of a phone number's length that the
// rules leave as it is passes only in a field the list names, so a field no plant reached cannot carry a number out.
func TestTheReviewFlagsAPhoneSizedNumberOffTheStructureList(t *testing.T) {
	t.Parallel()
	checks := newAudit()
	checks.visitInteger(60190000001, field{path: "WACommon.Mention.length", name: "length"}, math.MaxInt64)
	if len(checks.anomalies) != 0 {
		t.Fatalf("a listed structure field was flagged: %v", checks.anomalies)
	}
	checks.visitInteger(60190000001, field{path: "WACommon.Unlisted.count", name: "count"}, math.MaxInt64)
	checks.visitInteger(-60190000001, field{path: "WACommon.Unlisted.offset", name: "offset"}, math.MaxInt64)
	checks.visitInteger(99999999, field{path: "WACommon.Unlisted.small", name: "small"}, math.MaxInt64)
	if len(checks.anomalies) != 2 || !strings.Contains(checks.anomalies[0], "a phone number's length") {
		t.Errorf("two phone-sized numbers off the list and one shorter gave %v", checks.anomalies)
	}
}

var (
	testKey  = []byte("replay test key, not a real one")
	testBase = time.Date(2026, time.March, 1, 0, 0, 0, 0, time.UTC)
)

// fillDepth is how deep the generator nests messages: a message, its
// messages, and theirs. Every message type is also filled on its own, so
// depth limits nothing that a test would miss.
const fillDepth = 2

// fillValues is every type a recording holds, and every protobuf message
// reachable from one, each with every field set in the given shape.
func fillValues(shape fillShape) (*planter, []any, error) {
	f := newPlanter(shape, fillDepth)
	var values []any
	for _, recorded := range whatsAppTypes {
		values = append(values, f.plantValue(reflect.TypeOf(recorded), field{index: -1}, 0).Interface())
	}
	for _, descriptor := range listReachableMessages() {
		found, err := protoregistry.GlobalTypes.FindMessageByName(descriptor.FullName())
		if err != nil {
			return nil, nil, fmt.Errorf("%s: %w", descriptor.FullName(), err)
		}
		message := found.New()
		f.plantMessage(message, 0)
		values = append(values, message.Interface())
	}
	return f, values, nil
}

// listReachableMessages lists every message type a recorded value can hold,
// through an interface too (FBMessage holds one of several applications).
func listReachableMessages() []protoreflect.MessageDescriptor {
	seen := map[protoreflect.FullName]protoreflect.MessageDescriptor{}
	var visitMessage func(protoreflect.MessageDescriptor)
	visitMessage = func(descriptor protoreflect.MessageDescriptor) {
		if _, ok := seen[descriptor.FullName()]; ok || descriptor.IsMapEntry() {
			return
		}
		seen[descriptor.FullName()] = descriptor
		fields := descriptor.Fields()
		for i := range fields.Len() {
			if fields.Get(i).Message() != nil {
				visitMessage(fields.Get(i).Message())
			}
			if fields.Get(i).IsMap() && fields.Get(i).MapValue().Message() != nil {
				visitMessage(fields.Get(i).MapValue().Message())
			}
		}
	}
	visited := map[reflect.Type]bool{}
	var visitType func(reflect.Type)
	visitType = func(t reflect.Type) {
		if visited[t] {
			return
		}
		visited[t] = true
		if isGeneratedMessage(t) {
			visitMessage(reflect.Zero(t).Interface().(proto.Message).ProtoReflect().Descriptor())
			return
		}
		switch t.Kind() {
		case reflect.Interface:
			if t != errorType && t.NumMethod() > 0 {
				for _, message := range listImplementing(t) {
					visitMessage(message.Descriptor())
				}
			}
		case reflect.Pointer, reflect.Slice, reflect.Array, reflect.Map:
			visitType(t.Elem())
		case reflect.Struct:
			for i := range t.NumField() {
				visitType(t.Field(i).Type)
			}
		case reflect.Invalid, reflect.Bool, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
			reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr,
			reflect.Float32, reflect.Float64, reflect.Complex64, reflect.Complex128, reflect.Chan, reflect.Func,
			reflect.String, reflect.UnsafePointer:
		}
	}
	for _, recorded := range whatsAppTypes {
		visitType(reflect.TypeOf(recorded))
	}
	out := make([]protoreflect.MessageDescriptor, 0, len(seen))
	for _, descriptor := range seen {
		out = append(out, descriptor)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].FullName() < out[j].FullName() })
	return out
}

// scrubAll scrubs and encodes each value as a recording line would.
func scrubAll(scrubber *Scrubber, values []any) (string, error) {
	var out bytes.Buffer
	for _, value := range values {
		tree, err := encode(reflect.ValueOf(scrubber.Scrub(value)))
		if err != nil {
			return "", fmt.Errorf("encode %T: %w", value, err)
		}
		line, err := marshalRecordingLine(RecordingLine{Version: RecordingVersion, Kind: KindEvent, Type: formatTypeTag(value), Value: tree})
		if err != nil {
			return "", err
		}
		out.Write(line)
	}
	return out.String(), nil
}

// fillAndScrub is every recorded type filled in shape (fillValues), and the output of scrubbing it all with
// scrubber.
func fillAndScrub(shape fillShape, scrubber *Scrubber) (*planter, string, error) {
	f, values, err := fillValues(shape)
	if err != nil {
		return nil, "", err
	}
	out, err := scrubAll(scrubber, values)
	return f, out, err
}

var alphanumericRun = regexp.MustCompile(`[\p{L}\p{N}]+`)

// listTokens lists the output's maximal runs of letters and digits.
func listTokens(out string) map[string]bool {
	found := map[string]bool{}
	for _, token := range alphanumericRun.FindAllString(out, -1) {
		found[token] = true
	}
	return found
}

// listKeptPaths are the fields the scrubber passed a string through verbatim.
func listKeptPaths(report map[string]int) map[string]bool {
	return buildPathSet(ReviewReport(report).Kept)
}

// listSizePaths are the integer fields it kept a time-sized value in.
func listSizePaths(report map[string]int) map[string]bool {
	return buildPathSet(ReviewReport(report).Sizes)
}

func buildPathSet(counts map[string]int) map[string]bool {
	set := make(map[string]bool, len(counts))
	for path := range counts {
		set[path] = true
	}
	return set
}

// isMarker is a planted word: one with a digit (users, words of the planted
// sentences) or a planted token. Other words are a JID's server or the
// sentences' filler words.
func isMarker(word string) bool {
	return strings.ContainsAny(word, "0123456789") || strings.HasPrefix(word, tokenPrefix)
}

var rfc3339 = regexp.MustCompile(`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z`)

// Every string, byte slice or array, JID, time, float and integer in every
// field of every type a recording holds is planted with a unique value;
// after a scrub, none of them may be found in the output, in any encoding,
// except a token in a field the kept-fields list names and a size in a field
// the size-fields list names. JIDs, key material and floats may not survive
// at all. Every integer of 32 bits or more holds a real time, whatever its
// name, so no rule by name decides what this test checks.
func TestScrubLeavesNoPlantedIdentifierKeyOrContent(t *testing.T) {
	t.Parallel()
	for _, shape := range []fillShape{shapeToken, shapeJID, shapeText} {
		scrubber := NewScrubber(testKey, testBase)
		f, out, err := fillAndScrub(shape, scrubber)
		if err != nil {
			t.Fatal(err)
		}
		found := listTokens(out)
		kept := listKeptPaths(scrubber.Report())
		sizes := listSizePaths(scrubber.Report())
		for planted, path := range f.planted {
			for _, word := range alphanumericRun.FindAllString(planted, -1) {
				if isMarker(word) && found[word] && !kept[path] {
					t.Errorf("shape %d: %q of %q survived from %s", shape, word, planted, path)
				}
			}
		}
		for _, user := range f.users {
			if found[user] {
				t.Errorf("shape %d: JID user %s survived", shape, user)
			}
		}
		for _, survivor := range findSurvivingSecrets(f.secrets, found) {
			t.Errorf("shape %d: key material survived as %q", shape, survivor)
		}
		times := rfc3339.FindAllString(out, -1)
		for planted, path := range f.times {
			if (found[planted] || slices.Contains(times, planted)) && !sizes[path] && !kept[path] {
				t.Errorf("shape %d: the time %s survived from %s", shape, planted, path)
			}
		}
		for _, float := range f.floats {
			if strings.Contains(out, float) {
				t.Errorf("shape %d: the float %s survived", shape, float)
			}
		}
	}
}

// Every field whose rule keeps a value of its form keeps its planted token,
// so the kept-fields list is every field that can keep anything, not only
// those whose plant happened to validate.
func TestEveryKeepRuleKeepsItsPlant(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	f, _, err := fillAndScrub(shapeToken, scrubber)
	if err != nil {
		t.Fatal(err)
	}
	kept := listKeptPaths(scrubber.Report())
	if len(f.keep) == 0 {
		t.Fatal("no field keeps by its rule: the generator planted nothing to check")
	}
	for path := range f.keep {
		if !kept[path] {
			t.Errorf("%s keeps by its rule, but its planted token was not kept", path)
		}
	}
}

// findSurvivingSecrets are the runs of the planted byte slices found in the output, in every form an encoder could give
// them: raw, base64 and hex.
func findSurvivingSecrets(secrets [][]byte, found map[string]bool) []string {
	var survivors []string
	for _, secret := range secrets {
		forms := []string{string(secret), base64.StdEncoding.EncodeToString(secret), hex.EncodeToString(secret)}
		for _, form := range forms {
			for _, run := range alphanumericRun.FindAllString(form, -1) {
				if len(run) >= 12 && found[run] {
					survivors = append(survivors, run)
				}
			}
		}
	}
	return survivors
}

// The fields the scrubber keeps a string verbatim in, and the integer fields
// it keeps a time-sized value in, are reviewed lists; the review reads them
// too. A rule change that keeps a new field fails here until the list is
// updated (go test -run ReviewedFields -update) and its diff is reviewed.
func TestScrubKeepsOnlyTheReviewedFields(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	if _, _, err := fillAndScrub(shapeToken, scrubber); err != nil {
		t.Fatal(err)
	}
	golden.Check(t, "testdata/kept-fields.golden", sortLines(listKeptPaths(scrubber.Report())))
	sizes := listSizeFieldPaths()
	golden.Check(t, "testdata/size-fields.golden", sortLines(sizes))
	for path := range listSizePaths(scrubber.Report()) {
		if !sizes[path] {
			t.Errorf("the scrubber kept a size in %s, which the size rule does not name", path)
		}
	}
}

// listSizeFieldPaths lists every integer field a recording can hold in which the
// rule keeps a file's size: found by the rule over the fields themselves, so
// the list does not depend on which unit a plant happened to use.
func listSizeFieldPaths() map[string]bool {
	seconds := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC).Unix()
	found := map[string]bool{}
	note := func(at field, limit uint64) {
		if limit != 0 && classifyInteger(at, seconds, limit) == keepSize {
			found[at.path] = true
		}
	}
	for _, descriptor := range listReachableMessages() {
		fields := descriptor.Fields()
		for i := range fields.Len() {
			fd := fields.Get(i)
			at := findProtoField(fd)
			if !fd.IsMap() {
				note(at, findProtoLimit(fd.Kind()))
				continue
			}
			key, value := mapFields(at)
			note(key, findProtoLimit(fd.MapKey().Kind()))
			note(value, findProtoLimit(fd.MapValue().Kind()))
		}
	}
	visited := map[reflect.Type]bool{}
	var visit func(reflect.Type, field)
	visit = func(t reflect.Type, at field) {
		switch {
		case t == timeType || t == durationType || t == jidType || isGeneratedMessage(t):
		case findIntegerLimit(t) != 0:
			note(at, findIntegerLimit(t))
		case t.Kind() == reflect.Pointer || t.Kind() == reflect.Slice || t.Kind() == reflect.Array:
			visit(t.Elem(), at)
		case t.Kind() == reflect.Map:
			_, value := goMapFields(at, "")
			visit(t.Elem(), value)
		case t.Kind() == reflect.Struct && !visited[t]:
			visited[t] = true
			for i := range t.NumField() {
				if declared := t.Field(i); declared.IsExported() {
					visit(declared.Type, findStructField(t, declared))
				}
			}
		}
	}
	for _, recorded := range whatsAppTypes {
		visit(reflect.TypeOf(recorded), field{index: -1})
	}
	return found
}

func sortLines(set map[string]bool) []byte {
	return []byte(strings.Join(slices.Sorted(maps.Keys(set)), "\n") + "\n")
}

// A phone number planted in every integer field of 32 bits or more survives the scrub only in a field the reviewed
// structure list names: a count, a length, a duration or an enumeration, whose value says nothing of a person. An id
// maps and a time rebases, so neither may appear there. A field a whatsmeow bump adds, or a rule change that lets a
// number through, shows up as a diff of the list, which the security engineer reviews.
func TestAPhoneNumberSurvivesOnlyInAReviewedStructureField(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	f, out, err := fillAndScrub(shapePhone, scrubber)
	if err != nil {
		t.Fatal(err)
	}
	if len(f.phones) == 0 {
		t.Fatal("no integer field took a phone number")
	}
	found, survived := listTokens(out), map[string]bool{}
	for phone, path := range f.phones {
		if found[phone] {
			survived[path] = true
		}
	}
	golden.Check(t, "testdata/structure-fields.golden", sortLines(survived))
}

func TestScrubIsDeterministicForAKeyAndDiffersAcrossKeys(t *testing.T) {
	t.Parallel()
	_, values, err := fillValues(shapeText)
	if err != nil {
		t.Fatal(err)
	}
	first, firstErr := scrubAll(NewScrubber(testKey, testBase), values)
	second, secondErr := scrubAll(NewScrubber(testKey, testBase), values)
	other, otherErr := scrubAll(NewScrubber([]byte("another recording's key"), testBase), values)
	if err := errors.Join(firstErr, secondErr, otherErr); err != nil {
		t.Fatal(err)
	}
	if first != second {
		t.Fatal("the same key, base and input gave two different outputs")
	}
	if first == other {
		t.Fatal("two keys gave the same output: the mapping does not depend on the key")
	}
}

// A scrubbed value encodes, decodes into its own type and encodes again to
// the same bytes, so a player can hand it to whatsmeow's types; and the
// review finds nothing in it that a scrub cannot have written.
func TestScrubbedValuesRoundTripAndPassTheReview(t *testing.T) {
	t.Parallel()
	for _, shape := range []fillShape{shapeToken, shapeJID, shapeText} {
		_, values, err := fillValues(shape)
		if err != nil {
			t.Fatal(err)
		}
		scrubber := NewScrubber(testKey, testBase)
		checks := newAudit()
		for _, value := range values {
			scrubbed := reflect.ValueOf(scrubber.Scrub(value))
			first, err := encode(scrubbed)
			if err != nil {
				t.Fatalf("encode %T: %v", value, err)
			}
			raw, err := marshalRecordingLine(RecordingLine{Value: first})
			if err != nil {
				t.Fatal(err)
			}
			parsed, err := decodeJSON(raw)
			if err != nil {
				t.Fatal(err)
			}
			decoded, err := decode(scrubbed.Type(), parsed.(map[string]any)["value"])
			if err != nil {
				t.Fatalf("decode %T: %v", value, err)
			}
			second, err := encode(decoded)
			if err != nil {
				t.Fatal(err)
			}
			again, _ := marshalRecordingLine(RecordingLine{Value: second})
			if !bytes.Equal(raw, again) {
				t.Fatalf("%T changed through the codec:\n%s\n%s", value, raw, again)
			}
			valueWalk{leaf: checks}.walkValue(decoded.Interface())
		}
		if len(checks.anomalies) > 0 {
			t.Errorf("shape %d: the review flags scrubbed values:\n%s", shape, strings.Join(checks.anomalies, "\n"))
		}
	}
}

// The digit map is a keyed permutation at every width: no two runs of one length map to the same run, a run keeps its
// length, and it starts with 0 exactly when the original does, so a phone number stays one. Checked exhaustively up to
// four digits, where a hash that is not one to one merges values at once.
func TestTheDigitMapIsOneToOneAtEveryWidth(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for width := 1; width <= 4; width++ {
		seen := map[string]string{}
		for n := range int(math.Pow10(width)) {
			run := fmt.Sprintf("%0*d", width, n)
			mapped := scrubber.mapDigits(run)
			switch {
			case len(mapped) != width || !isDigits(mapped):
				t.Fatalf("%q became %q", run, mapped)
			case (mapped[0] == '0') != (run[0] == '0'):
				t.Fatalf("%q became %q: a leading zero came or went", run, mapped)
			case seen[mapped] != "":
				t.Fatalf("%q and %q both became %q", seen[mapped], run, mapped)
			}
			seen[mapped] = run
		}
	}
	if long := "601234567890123456789012345"; scrubber.mapDigits(long) == long || len(scrubber.mapDigits(long)) != len(long) {
		t.Errorf("a %d-digit run became %q", len(long), scrubber.mapDigits(long))
	}
}

// The map depends on the recording's key, so another key maps the same run elsewhere, and maps alike within itself.
func TestTheDigitMapIsKeyed(t *testing.T) {
	t.Parallel()
	first, second := NewScrubber(testKey, testBase), NewScrubber([]byte("another recording's key"), testBase)
	differ := 0
	for n := 1000; n < 1100; n++ {
		run := strconv.Itoa(n)
		if first.mapDigits(run) != NewScrubber(testKey, testBase).mapDigits(run) {
			t.Fatalf("%s mapped two ways under one key", run)
		}
		if first.mapDigits(run) != second.mapDigits(run) {
			differ++
		}
	}
	if differ < 90 {
		t.Errorf("only %d of 100 runs mapped differently under another key", differ)
	}
}

// An integer id maps as its decimal does in a JID or text wherever that fits its type, and otherwise to another value
// its type holds, still one to one: every id of a byte-sized field maps to a distinct non-zero byte.
func TestAnIntegerIDMapsLikeItsDigitsAndStaysOneToOneInItsType(t *testing.T) {
	t.Parallel()
	scrubber := NewScrubber(testKey, testBase)
	for _, n := range []uint64{4821, 60123456789, 100012345678901, math.MaxInt64} {
		want, err := strconv.ParseUint(scrubber.mapDigits(strconv.FormatUint(n, 10)), 10, 64)
		if err == nil && want <= math.MaxInt64 && scrubber.mapIDNumber(n, math.MaxInt64) != want {
			t.Errorf("%d maps to %d as an integer and to %d as digits", n, scrubber.mapIDNumber(n, math.MaxInt64), want)
		}
	}
	for _, limit := range []uint64{math.MaxUint8, 1000} {
		seen := map[uint64]uint64{}
		for n := uint64(1); n <= limit; n++ {
			mapped := scrubber.mapIDNumber(n, limit)
			if mapped == 0 || mapped > limit || seen[mapped] != 0 {
				t.Fatalf("under %d, %d became %d (already %d's)", limit, n, mapped, seen[mapped])
			}
			seen[mapped] = n
		}
	}
	if got := scrubber.visitInteger(math.MinInt64, field{name: "senderFbid"}, math.MaxInt64); got >= 0 {
		t.Errorf("the least int64 id became %d, not another negative id", got)
	}
}
