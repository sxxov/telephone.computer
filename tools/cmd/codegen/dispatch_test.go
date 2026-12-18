package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/encoding/protodelim"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/golden"
	"telephone.computer/shared/harness/sink"
)

// readWireHex returns a value's bytes in testdata/wire.txt, in hex: what the Go core encodes, and what the Swift and
// Kotlin tests decode from the same file, so the three codecs agree on the wire.
func readWireHex(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile("testdata/wire.txt")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(strings.TrimSpace(string(b)), "\n") {
		if key, value, _ := strings.Cut(line, " "); key == name {
			return value
		}
	}
	t.Fatalf("testdata/wire.txt has no %s", name)
	return ""
}

func makeRefusal(reason corev1.SendRefusal) *corev1.SendResponse {
	return &corev1.SendResponse{Outcome: &corev1.SendResponse_Refused_{Refused: &corev1.SendResponse_Refused{Reason: reason}}}
}

// makeFound returns a secret the app's store holds: ReadSecretResponse{found: {value}}.
func makeFound(value string) *corev1.ReadSecretResponse {
	return &corev1.ReadSecretResponse{
		Outcome: &corev1.ReadSecretResponse_Found_{Found: &corev1.ReadSecretResponse_Found{Value: value}},
	}
}

// makeChanges returns an observed update whose order matters: the row "a" inserted after the row "b", then "b" removed.
// Applied the other way round, the insert names a row the list no longer holds.
func makeChanges() *corev1.ObserveTimelineResponse {
	return &corev1.ObserveTimelineResponse{
		Rows: []*corev1.TimelineRow{{
			Key: "a", SenderName: "A", SentAt: timestamppb.New(time.Unix(1234, 5)),
			Status: corev1.MessageStatus_MESSAGE_STATUS_SENT, FromMe: true,
			Quote:  &corev1.TimelineRow_Quote{Quote: &corev1.TimelineRow_Quote_Empty_{Empty: &corev1.TimelineRow_Quote_Empty{}}},
			Memory: corev1.MemoryMark_MEMORY_MARK_NONE, Run: corev1.RunPosition_RUN_POSITION_ALONE,
			Summary: &corev1.MessageSummary{FromMe: true, MediaKind: corev1.MediaKind_MEDIA_KIND_NONE,
				Kind: corev1.RowKind_ROW_KIND_MESSAGE},
			Kind: corev1.RowKind_ROW_KIND_MESSAGE,
		}},
		Changes: []*corev1.RowChange{
			{Change: &corev1.RowChange_Insert_{Insert: &corev1.RowChange_Insert{Row: 0, AfterKey: "b"}}},
			{Change: &corev1.RowChange_Remove_{Remove: &corev1.RowChange_Remove{Key: "b"}}},
		},
	}
}

// wire.txt holds each value as the Go core encodes it, a line per value, sorted by name. A change to an encoding fails
// here until `go test ./codegen -run TestWireBytesTheAppsDecode -update` rewrites the file, whose diff is reviewed and
// whose values the apps' tests then decode. One line is a stream: delimited, the changes update and then the time zone
// answer, each after its length as a varint, as protodelim writes them and the apps split them.
func TestWireBytesTheAppsDecode(t *testing.T) {
	t.Parallel()
	values := map[string]proto.Message{
		"refused": makeRefusal(corev1.SendRefusal_SEND_REFUSAL_TOO_LONG),
		// The apps refuse both: a refusal names its reason, and one they do not know means another schema.
		"refused_no_reason":      makeRefusal(0),
		"refused_unknown_reason": makeRefusal(9),
		"changes":                makeChanges(),
		"setup_imports": &corev1.ObserveSetupResponse{
			Snapshot: true,
			Rows: []*corev1.SetupRow{{
				Key: "setup", Screen: corev1.SetupScreen_SETUP_SCREEN_IMPORTING,
				Imports: []*corev1.SetupImport{
					{AccountKey: "first", Phase: corev1.SetupImportPhase_SETUP_IMPORT_PHASE_WAITING,
						Reason: corev1.SetupStuckReason_SETUP_STUCK_REASON_NONE},
					{AccountKey: "second", Phase: corev1.SetupImportPhase_SETUP_IMPORT_PHASE_RECEIVING,
						Chats: 4, Messages: 9, Reason: corev1.SetupStuckReason_SETUP_STUCK_REASON_NONE},
					{AccountKey: "third", Phase: corev1.SetupImportPhase_SETUP_IMPORT_PHASE_RECEIVING,
						Chats: 4, Messages: 9, Stuck: true, Reason: corev1.SetupStuckReason_SETUP_STUCK_REASON_PHONE_QUIET},
					{AccountKey: "fourth", Phase: corev1.SetupImportPhase_SETUP_IMPORT_PHASE_IMPORTED,
						Chats: 7, Messages: 14, Reason: corev1.SetupStuckReason_SETUP_STUCK_REASON_NONE},
				},
			}},
		},
		// The platform host's: the core's call, and the app's answers.
		"secret_request": &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN},
		"secret_found":   makeFound("t"),
		"secret_missing": &corev1.ReadSecretResponse{
			Outcome: &corev1.ReadSecretResponse_Missing_{Missing: &corev1.ReadSecretResponse_Missing{}},
		},
		"time_zone": &corev1.ReadTimeZoneResponse{Name: "UTC"},
		// A background deadline the OS states; one it does not state is the empty answer.
		"background_deadline": &corev1.ReadBackgroundDeadlineResponse{Deadline: timestamppb.New(time.Unix(1234, 0))},
		// A chat with no activity the phone knows: no time, which the apps decode as none.
		"inbox_row_no_activity": &corev1.InboxRow{Key: "a", Kind: corev1.ChatKind_CHAT_KIND_DIRECT,
			Preview: &corev1.InboxPreview{Preview: &corev1.InboxPreview_Empty_{Empty: &corev1.InboxPreview_Empty{}}}},
	}
	lines := map[string]string{
		"delimited":             encodeDelimitedHex(t, values["changes"], values["time_zone"]),
		"method_send":           hex.EncodeToString([]byte(corev1.ChatServiceSendProcedure)),
		"method_read_secret":    hex.EncodeToString([]byte(corev1.PlatformHostServiceReadSecretProcedure)),
		"method_write_secret":   hex.EncodeToString([]byte(corev1.PlatformHostServiceWriteSecretProcedure)),
		"method_delete_secret":  hex.EncodeToString([]byte(corev1.PlatformHostServiceDeleteSecretProcedure)),
		"method_read_time_zone": hex.EncodeToString([]byte(corev1.PlatformHostServiceReadTimeZoneProcedure)),
		"method_read_background_deadline": hex.EncodeToString(
			[]byte(corev1.PlatformHostServiceReadBackgroundDeadlineProcedure)),
	}
	for name, m := range values {
		lines[name] = golden.EncodeHex(t, m)
	}
	var wire strings.Builder
	for _, name := range slices.Sorted(maps.Keys(lines)) {
		fmt.Fprintf(&wire, "%s %s\n", name, lines[name])
	}
	golden.Check(t, "testdata/wire.txt", []byte(wire.String()))
}

// encodeDelimitedHex returns ms as protodelim writes a stream of them, deterministically, in hex.
func encodeDelimitedHex(t *testing.T, ms ...proto.Message) string {
	t.Helper()
	var b bytes.Buffer
	opts := protodelim.MarshalOptions{MarshalOptions: proto.MarshalOptions{Deterministic: true}}
	for _, m := range ms {
		if _, err := opts.MarshalTo(&b, m); err != nil {
			t.Fatal(err)
		}
	}
	return hex.EncodeToString(b.Bytes())
}

// chat answers Send with a refusal and streams two updates for any timeline; its other methods are unbuilt.
type chat struct {
	corev1.UnimplementedChatService
}

// services serves chat, and the inbox as unbuilt.
var services = &corev1.Services{Chat: chat{}, Inbox: corev1.UnimplementedInboxService{}}

func (chat) Send(_ context.Context, req *corev1.SendRequest) (*corev1.SendResponse, error) {
	if req.GetText() == "" {
		return nil, errors.New("empty")
	}
	return makeRefusal(corev1.SendRefusal_SEND_REFUSAL_TOO_LONG), nil
}

func (chat) ObserveTimeline(_ context.Context, req *corev1.ObserveTimelineRequest,
	send func(*corev1.ObserveTimelineResponse) error) error {
	for range 2 {
		if err := send(makeChanges()); err != nil {
			return err
		}
	}
	return nil
}

func TestCallDecodesDispatchesAndEncodes(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	req, _ := proto.Marshal(&corev1.SendRequest{ChatKey: "c", Text: "hi"})
	b, err := corev1.Call(ctx, services, corev1.ChatServiceSendProcedure, req)
	if want := readWireHex(t, "refused"); err != nil || hex.EncodeToString(b) != want {
		t.Fatalf("Call = %x, %v; want %s", b, err, want)
	}
	if _, err := corev1.Call(ctx, services, corev1.ChatServiceSendProcedure, nil); err == nil || err.Error() != "empty" {
		t.Errorf("a method's error = %v, want it returned as is", err)
	}
	if _, err := corev1.Call(ctx, services, corev1.ChatServiceSendProcedure, []byte{0xff}); err == nil {
		t.Error("a request that does not decode was dispatched")
	}
	_, err = corev1.Call(ctx, services, corev1.ChatServiceObserveTimelineProcedure, nil)
	if !errors.Is(err, corev1.ErrUnknownProcedure) {
		t.Errorf("Call on a streaming method = %v, want ErrUnknownProcedure", err)
	}
}

// A method the core does not define fails, through Call and Subscribe alike, naming its procedure and wrapping
// errors.ErrUnsupported.
func TestAnUnbuiltMethodFailsNamingItsProcedure(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, err := corev1.Call(ctx, services, corev1.ChatServiceMarkReadProcedure, nil)
	if !errors.Is(err, errors.ErrUnsupported) || !strings.HasPrefix(err.Error(), corev1.ChatServiceMarkReadProcedure+": ") {
		t.Errorf("Call on an unbuilt method = %v, want its procedure and ErrUnsupported", err)
	}
	err = corev1.Subscribe(ctx, services, corev1.InboxServiceObserveInboxProcedure, nil, func([]byte) error { return nil })
	if !errors.Is(err, errors.ErrUnsupported) || !strings.HasPrefix(err.Error(), corev1.InboxServiceObserveInboxProcedure+": ") {
		t.Errorf("Subscribe on an unbuilt method = %v, want its procedure and ErrUnsupported", err)
	}
}

// The core calls the app through the platform host's client: it encodes the request, names the procedure the apps'
// dispatchers answer, and decodes the answer; a failed call and an answer that does not decode both fail, with no
// answer.
func TestTheHostClientCallsTheAppAndDecodesItsAnswer(t *testing.T) {
	t.Parallel()
	answer, _ := hex.DecodeString(readWireHex(t, "secret_found"))
	var called string
	host := corev1.NewPlatformHostServiceClient(func(procedure string, request []byte) ([]byte, error) {
		called = procedure + " " + hex.EncodeToString(request)
		return answer, nil
	})
	got, err := host.ReadSecret(t.Context(), &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
	if err != nil || !proto.Equal(got, makeFound("t")) {
		t.Fatalf("ReadSecret = %v, %v; want the secret t", got, err)
	}
	if want := corev1.PlatformHostServiceReadSecretProcedure + " " + readWireHex(t, "secret_request"); called != want {
		t.Errorf("called %s; want %s", called, want)
	}

	refused := errors.New("locked")
	failing := corev1.NewPlatformHostServiceClient(func(string, []byte) ([]byte, error) { return nil, refused })
	if got, err := failing.ReadTimeZone(t.Context(), &corev1.ReadTimeZoneRequest{}); got != nil || !errors.Is(err, refused) {
		t.Errorf("a failed call = %v, %v; want nil and the app's error", got, err)
	}
	garbled := corev1.NewPlatformHostServiceClient(func(string, []byte) ([]byte, error) { return []byte{0xff}, nil })
	if got, err := garbled.ReadTimeZone(t.Context(), &corev1.ReadTimeZoneRequest{}); got != nil || err == nil {
		t.Errorf("an answer that does not decode = %v, %v; want nil and an error", got, err)
	}
}

// A host call is bounded by its caller's context (RFC §5.5): one the app has not answered when the context ends
// returns the context's cause at once, its late answer dropped, and one whose context has ended already never reaches
// the app.
func TestAHostCallEndsWithItsContext(t *testing.T) {
	t.Parallel()
	answer, _ := hex.DecodeString(readWireHex(t, "time_zone"))
	stop := errors.New("the caller stopped waiting")
	for name, tc := range map[string]struct {
		answerAfter time.Duration // when the app answers
		endAfter    time.Duration // when the caller's context ends
		calls       int           // calls that reach the app
		want        error         // nil: the answer
	}{
		"an answer in time":                     {answerAfter: time.Second, endAfter: time.Minute, calls: 1},
		"the context ends first":                {answerAfter: time.Hour, endAfter: time.Minute, calls: 1, want: stop},
		"the context had ended before the call": {answerAfter: time.Second, calls: 0, want: stop},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var calls atomic.Int32
				host := corev1.NewPlatformHostServiceClient(func(string, []byte) ([]byte, error) {
					calls.Add(1)
					time.Sleep(tc.answerAfter)
					return answer, nil
				})
				ctx, cancel := context.WithCancelCause(t.Context())
				defer cancel(nil)
				if tc.endAfter == 0 {
					cancel(stop)
				} else {
					defer time.AfterFunc(tc.endAfter, func() { cancel(stop) }).Stop()
				}
				start := time.Now()
				got, err := host.ReadTimeZone(ctx, &corev1.ReadTimeZoneRequest{})
				if tc.want == nil && (err != nil || got.GetName() != "UTC") {
					t.Errorf("ReadTimeZone = %v, %v; want UTC", got, err)
				}
				if tc.want != nil && (got != nil || !errors.Is(err, tc.want)) {
					t.Errorf("ReadTimeZone = %v, %v; want nil and the context's cause", got, err)
				}
				if took, most := time.Since(start), min(tc.answerAfter, tc.endAfter); took > most {
					t.Errorf("ReadTimeZone returned after %v, want by %v", took, most)
				}
				// The app's late answer arrives, and goes nowhere.
				time.Sleep(tc.answerAfter)
				synctest.Wait()
				if int(calls.Load()) != tc.calls {
					t.Errorf("%d calls reached the app, want %d", calls.Load(), tc.calls)
				}
			})
		})
	}
}

// The core keeps its session token through the platform host's client, and no error the client returns quotes it: not
// for a write that does not encode, an answer holding the token that is cut short or is not UTF-8, or a write the app
// refuses, which fails with the app's error alone.
func TestTheHostClientsErrorsQuoteNoSecret(t *testing.T) {
	t.Parallel()
	token := "session-" + sink.Sentinel
	answer, err := proto.Marshal(makeFound(token))
	if err != nil {
		t.Fatal(err)
	}
	answering := func(b []byte) corev1.PlatformHostService {
		return corev1.NewPlatformHostServiceClient(func(string, []byte) ([]byte, error) { return b, nil })
	}
	cut, garbled := answer[:len(answer)-1], append(answer[:len(answer)-1:len(answer)-1], 0xff)
	refused := errors.New("locked")
	write := func(value string, host corev1.PlatformHostService) error {
		_, err := host.WriteSecret(t.Context(),
			&corev1.WriteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN, Value: value})
		return err
	}
	read := func(host corev1.PlatformHostService) error {
		_, err := host.ReadSecret(t.Context(), &corev1.ReadSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
		return err
	}
	for name, err := range map[string]error{
		"a write that does not encode": write(token+"\xff", answering(nil)),
		"an answer cut short":          read(answering(cut)),
		"an answer that is not UTF-8":  read(answering(garbled)),
	} {
		if err == nil {
			t.Errorf("%s: no error", name)
			continue
		}
		for _, printed := range []string{err.Error(), fmt.Sprintf("%+v", err), fmt.Sprintf("%#v", err)} {
			if form, holds := sink.FindSentinel(printed); holds {
				t.Errorf("%s: the error quotes the session token, %s: %s", name, form, printed)
			}
		}
	}
	err = write(token, corev1.NewPlatformHostServiceClient(func(string, []byte) ([]byte, error) { return nil, refused }))
	if !errors.Is(err, refused) || err.Error() != refused.Error() {
		t.Errorf("a refused write = %v, want the app's error as is", err)
	}
}

func TestSubscribeStreamsEncodedUpdatesUntilSendFails(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	var got []string
	err := corev1.Subscribe(ctx, services, corev1.ChatServiceObserveTimelineProcedure, nil, func(b []byte) error {
		got = append(got, hex.EncodeToString(b))
		return nil
	})
	if err != nil || len(got) != 2 || got[0] != readWireHex(t, "changes") {
		t.Fatalf("Subscribe = %v, %v", got, err)
	}
	stop := errors.New("stop")
	err = corev1.Subscribe(ctx, services, corev1.ChatServiceObserveTimelineProcedure, nil,
		func([]byte) error { return stop })
	if !errors.Is(err, stop) {
		t.Errorf("Subscribe after send failed = %v, want the send error", err)
	}
	err = corev1.Subscribe(ctx, services, corev1.ChatServiceSendProcedure, nil, func([]byte) error { return nil })
	if !errors.Is(err, corev1.ErrUnknownProcedure) {
		t.Errorf("Subscribe on a unary method = %v, want ErrUnknownProcedure", err)
	}
}
