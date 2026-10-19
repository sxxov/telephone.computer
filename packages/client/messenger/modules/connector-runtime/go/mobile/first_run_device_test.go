package mobile

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// The device half of the first-run scenario (tests/scenario/first-run). It is
// not a test of its own: the scenario builds this package's test binary and
// runs it with FIRST_RUN_DEVICE=1, and the binary then plays a phone's
// messenger core on its own process: the real runtime (connector, local
// database, sync service) with a fake WhatsApp server and its phone on
// loopback. The scenario drives it over stdin and stdout, one JSON object
// a line, prefixed by deviceLinePrefix because the runtime also logs to stdout:
//
//	{"id": 1, "op": "call", "args": {...}}      ->  {"id": 1, "result": ...} or {"id": 1, "error": "..."}
//	                                            <-  {"event": "onSyncStatusChange", "payload": "..."}
//
// The operations are the native module's (open, call, startSync, the
// WhatsApp login) and the phone's (pair, send history, go offline). Killing
// the process is the scenario's kill -9 of the runtime; stdin closing is a
// clean stop.

const deviceLinePrefix = "@@ "

type deviceRequest struct {
	ID   int64           `json:"id"`
	Op   string          `json:"op"`
	Args json.RawMessage `json:"args"`
}

type deviceHost struct {
	t      *testing.T
	server *fakeWhatsApp
	phone  *fakePhone

	out     *json.Encoder
	writeMu sync.Mutex

	mu      sync.Mutex
	runtime *Runtime
}

func TestFirstRunDevice(t *testing.T) {
	if os.Getenv("FIRST_RUN_DEVICE") != "1" {
		t.Skip("the device half of tests/scenario/first-run, started by it with FIRST_RUN_DEVICE=1")
	}
	host := &deviceHost{t: t, out: json.NewEncoder(os.Stdout)}
	t.Cleanup(func() {
		if runtime := host.current(); runtime != nil {
			_ = runtime.Close()
		}
	})
	var requests sync.WaitGroup
	input := bufio.NewReaderSize(os.Stdin, 1<<20)
	for {
		line, err := input.ReadBytes('\n')
		if len(line) > 0 {
			var request deviceRequest
			if json.Unmarshal(line, &request) == nil && request.Op != "" {
				requests.Add(1)
				go func() {
					defer requests.Done()
					host.answer(request)
				}()
			}
		}
		if err != nil {
			break
		}
	}
	requests.Wait()
}

func (host *deviceHost) emit(value any) {
	host.writeMu.Lock()
	defer host.writeMu.Unlock()
	_, _ = os.Stdout.WriteString(deviceLinePrefix)
	_ = host.out.Encode(value)
}

func (host *deviceHost) current() *Runtime {
	host.mu.Lock()
	defer host.mu.Unlock()
	return host.runtime
}

func (host *deviceHost) answer(request deviceRequest) {
	defer func() {
		if recovered := recover(); recovered != nil {
			host.emit(map[string]any{"id": request.ID, "error": fmt.Sprint("panic: ", recovered)})
		}
	}()
	result, err := host.run(request.Op, request.Args)
	if err != nil {
		host.emit(map[string]any{"id": request.ID, "error": err.Error()})
		return
	}
	host.emit(map[string]any{"id": request.ID, "result": result})
}

// deviceSink hands the runtime's hints to the scenario as the native module
// hands them to the app.
type deviceSink struct{ host *deviceHost }

func (sink deviceSink) OnNativeEvent(name, payload string) {
	sink.host.emit(map[string]any{"event": name, "payload": payload})
}

func (sink deviceSink) OnLocalChange(_, connectionID, generation string) {
	runtime := sink.host.current()
	if runtime == nil {
		return
	}
	if payload, err := runtime.TakeLocalChange(connectionID, generation); err == nil && payload != "" {
		sink.host.emit(map[string]any{"event": "onReadModelChange", "payload": payload})
	}
}

func decodeArgs[T any](raw json.RawMessage) (T, error) {
	var args T
	if len(raw) == 0 {
		return args, nil
	}
	return args, json.Unmarshal(raw, &args)
}

type handle struct {
	ConnectionID   string `json:"connectionId"`
	Generation     string `json:"generation"`
	AttemptID      string `json:"attemptId"`
	PhoneNumber    string `json:"phoneNumber"`
	AfterAccountID string `json:"afterAccountId"`
	Limit          int    `json:"limit"`
}

func (host *deviceHost) run(op string, raw json.RawMessage) (any, error) {
	if result, handled, err := host.runPhone(op, raw); handled {
		return result, err
	}
	if op == "open" {
		return host.open(raw)
	}
	runtime := host.current()
	if runtime == nil {
		return nil, errors.New("the runtime is not open")
	}
	switch op {
	case "close":
		host.mu.Lock()
		host.runtime = nil
		host.mu.Unlock()
		return nil, runtime.Close()
	case "call":
		args, err := decodeArgs[struct{ Method, Request string }](raw)
		if err != nil {
			return nil, err
		}
		return runtime.Call(args.Method, args.Request)
	case "startSync":
		args, err := decodeArgs[struct{ Config string }](raw)
		if err != nil {
			return nil, err
		}
		return nil, runtime.StartSync(args.Config)
	case "stopSync":
		runtime.StopSync()
		return nil, nil
	case "startWhatsAppPhoneLogin", "nextWhatsAppPhoneLoginStep", "submitWhatsAppPhoneNumber", "cancelWhatsAppPhoneLogin", "listLinkedAccounts":
		args, err := decodeArgs[handle](raw)
		if err != nil {
			return nil, err
		}
		return host.login(runtime, op, args)
	case "stats":
		var events, chats int64
		err := runtime.db.QueryRow(`SELECT COUNT(*) FROM local_event`).Scan(&events)
		if err == nil {
			err = runtime.db.QueryRow(`SELECT COUNT(*) FROM portal WHERE mxid <> ''`).Scan(&chats)
		}
		return map[string]int64{"events": events, "portals": chats}, err
	}
	return nil, fmt.Errorf("unknown operation %q", op)
}

func (host *deviceHost) login(runtime *Runtime, op string, args handle) (any, error) {
	switch op {
	case "startWhatsAppPhoneLogin":
		return runtime.StartWhatsAppPhoneLogin(args.ConnectionID, args.Generation)
	case "nextWhatsAppPhoneLoginStep":
		return runtime.NextWhatsAppPhoneLoginStep(args.ConnectionID, args.Generation, args.AttemptID)
	case "submitWhatsAppPhoneNumber":
		return nil, runtime.SubmitWhatsAppPhoneNumber(args.ConnectionID, args.Generation, args.AttemptID, args.PhoneNumber)
	case "listLinkedAccounts":
		return runtime.ListLinkedAccounts(args.ConnectionID, args.Generation, args.AfterAccountID, args.Limit)
	}
	return nil, runtime.CancelWhatsAppPhoneLogin(args.ConnectionID, args.Generation, args.AttemptID)
}

// open starts the runtime on a directory the scenario owns, restoring the
// account linked there. dispatchWaitMs shortens the connector's pause before
// it creates the chats of a first sync (production: a minute); zero keeps it.
func (host *deviceHost) open(raw json.RawMessage) (any, error) {
	args, err := decodeArgs[struct {
		Dir            string `json:"dir"`
		DispatchWaitMs int    `json:"dispatchWaitMs"`
	}](raw)
	if err != nil {
		return nil, err
	}
	path := filepath.Join(args.Dir, "whatsapp.db")
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		if err := os.WriteFile(path, nil, 0o600); err != nil {
			return nil, err
		}
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		return nil, err
	}
	if args.DispatchWaitMs > 0 {
		runtime.whatsAppSource.Config.HistorySync.DispatchWait = time.Duration(args.DispatchWaitMs) * time.Millisecond
	}
	host.mu.Lock()
	host.runtime = runtime
	host.mu.Unlock()
	runtime.SetLocalChangeSink(deviceSink{host})
	return runtime.Identity(), nil
}

// runPhone runs the operations of the fake phone and its network.
func (host *deviceHost) runPhone(op string, raw json.RawMessage) (any, bool, error) {
	switch op {
	case "phone.start":
		args, err := decodeArgs[struct{ Account string }](raw)
		if err != nil {
			return nil, true, err
		}
		host.server = startFakeWhatsApp(host.t)
		host.phone = newFakePhone(args.Account)
		host.server.setPhone(host.phone)
		host.t.Cleanup(host.server.routeWhatsApp())
		return nil, true, nil
	case "phone.enterCode":
		args, err := decodeArgs[struct{ Code string }](raw)
		if err != nil {
			return nil, true, err
		}
		return nil, true, host.phone.enterCode(args.Code)
	case "phone.offline":
		args, err := decodeArgs[struct{ Offline bool }](raw)
		if err != nil {
			return nil, true, err
		}
		host.server.setOffline(args.Offline)
		return nil, true, nil
	case "phone.sendHistory":
		args, err := decodeArgs[struct {
			Plan    historyPlan
			Payload int
		}](raw)
		if err != nil {
			return nil, true, err
		}
		return nil, true, host.sendHistory(args.Plan, args.Payload)
	case "phone.receive":
		args, err := decodeArgs[struct{ Conversation, ID, Text string }](raw)
		if err != nil {
			return nil, true, err
		}
		return nil, true, host.receive(args.Conversation, args.ID, args.Text)
	}
	return nil, false, nil
}

func (host *deviceHost) client() (*wa.WhatsAppClient, error) {
	runtime := host.current()
	if runtime == nil {
		return nil, errors.New("the runtime is not open")
	}
	return whatsAppClient(runtime)
}

func (host *deviceHost) sendHistory(plan historyPlan, payload int) error {
	client, err := host.client()
	if err != nil {
		return err
	}
	return sendHistory(context.Background(), client, plan, payload, time.Now())
}

// receive is a message from a contact arriving on the phone while the
// companion is connected.
func (host *deviceHost) receive(conversation, id, text string) error {
	client, err := host.client()
	if err != nil {
		return err
	}
	chat := types.NewJID(conversation, types.HiddenUserServer)
	client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: chat},
			ID:            types.MessageID(id), Timestamp: time.Now().Truncate(time.Second),
		},
		Message: &waE2E.Message{Conversation: proto.String(text)},
	})
	return nil
}
