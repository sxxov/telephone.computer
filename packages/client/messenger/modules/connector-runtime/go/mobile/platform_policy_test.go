package mobile

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
)

// These settings keep an account quiet toward its source (C130). Each is
// pinned: the test fails if one flips, so changing one is a decision.
func TestWhatsAppBridgeSettingsAreThePlatformPolicy(t *testing.T) {
	config := openWhatsAppSourceRuntime(t).whatsAppSource.Config
	if config.SendPresenceOnTyping {
		t.Error("send_presence_on_typing is on: typing would show the account online")
	}
	history := config.HistorySync
	if history.RequestFullSync || history.FullSyncConfig.DaysLimit != 0 || history.FullSyncConfig.SizeLimit != 0 {
		t.Errorf("request_full_sync is on: %+v", history)
	}
	if history.BackwardsOnDemand {
		t.Error("backwards_on_demand is on: the phone would be asked for older history")
	}
	// Zero is the value an unset field has, and it creates no chat from the
	// first history sync: the chat list stays empty. The sync's size is the
	// phone's own bounded one (request_full_sync is off), so every
	// conversation in it becomes a chat.
	if history.MaxInitialConversations != -1 {
		t.Errorf("max_initial_conversations = %d, want -1 (every conversation in the first sync)", history.MaxInitialConversations)
	}
	if history.DispatchWait != whatsAppHistoryDispatchWait || history.DispatchWait <= 0 {
		t.Errorf("dispatch_wait = %v, want %v: chats are made as chunks land (C150), and zero would make them from the first chunk's partial history before the rest is stored", history.DispatchWait, whatsAppHistoryDispatchWait)
	}
	if history.MediaRequests.AutoRequestMedia {
		t.Error("auto_request_media is on: media would be requested without the person asking")
	}
	if config.EnableStatusBroadcast || !config.DisableStatusBroadcastSend {
		t.Errorf("status broadcast: enable=%v, disable send=%v", config.EnableStatusBroadcast, config.DisableStatusBroadcastSend)
	}
}

// A new WhatsApp chat gets its history as bridgev2 forward backfill, one local
// event per message (the local Matrix refuses batch send). With backfill off,
// the chats the first sync creates stay empty.
func TestWhatsAppBackfillIsOnAndBounded(t *testing.T) {
	backfill := openWhatsAppSourceRuntime(t).bridge.Config.Backfill
	if !backfill.Enabled {
		t.Fatal("bridgev2 backfill is off: new WhatsApp chats would stay empty")
	}
	if backfill.MaxInitialMessages != 1000 {
		t.Errorf("max_initial_messages = %d, want 1000: zero or less backfills no new chat", backfill.MaxInitialMessages)
	}
	if backfill.MaxCatchupMessages != 500 {
		t.Errorf("max_catchup_messages = %d, want 500", backfill.MaxCatchupMessages)
	}
	if backfill.UnreadHoursThreshold != 720 {
		t.Errorf("unread_hours_threshold = %d, want 720", backfill.UnreadHoursThreshold)
	}
	// Thread backfill is upstream's default (50): WhatsApp has no threads, so
	// no message asks for it.
	if backfill.Queue.AnyEnabled() {
		t.Errorf("the backward queue is on: %+v", backfill)
	}
}

// Messenger and Instagram keep bridgev2 backfill off: it would fetch each new
// thread's history from Meta, which the policy bounds to the thread backfill
// above and nothing more.
func TestMetaBridgeKeepsBackfillOff(t *testing.T) {
	for _, network := range []string{"facebook_messenger", "instagram"} {
		runtime, _ := openMetaRuntime(t, network)
		if backfill := runtime.bridge.Config.Backfill; backfill.Enabled || backfill.Queue.AnyEnabled() {
			t.Errorf("%s bridgev2 backfill is on: %+v", network, backfill)
		}
	}
}

func TestMetaBridgeSettingsAreThePlatformPolicy(t *testing.T) {
	checkBackfill := func(network string, batches int, delay time.Duration, reconnect int) {
		t.Helper()
		// Upstream's -1 is every thread; the bound is none or a few pages.
		if batches < 0 || batches > metaThreadBackfillCeiling || batches != metaThreadBackfillBatches {
			t.Errorf("%s thread backfill batch count = %d, want %d within 0..%d", network, batches, metaThreadBackfillBatches, metaThreadBackfillCeiling)
		}
		if delay < 2*time.Second {
			t.Errorf("%s backfill delay = %v, want at least 2s between pages", network, delay)
		}
		if reconnect < 3600 {
			t.Errorf("%s min full reconnect = %ds, want at least an hour", network, reconnect)
		}
	}
	messengerRuntime, _ := openMetaRuntime(t, "facebook_messenger")
	messenger, ok := messengerRuntime.bridge.Network.(*connector.MetaConnector)
	if !ok {
		t.Fatal("Messenger connector has an unexpected type")
	}
	if messenger.Config.SendPresenceOnTyping {
		t.Error("Messenger send_presence_on_typing is on")
	}
	checkBackfill("Messenger", messenger.Config.ThreadBackfill.BatchCount, messenger.Config.ThreadBackfill.BatchDelay, messenger.Config.MinFullReconnectIntervalSeconds)
	instagramRuntime, _ := openMetaRuntime(t, "instagram")
	instagram, ok := instagramRuntime.bridge.Network.(*igconnector.IGConnector)
	if !ok {
		t.Fatal("Instagram connector has an unexpected type")
	}
	if !instagram.Config.DisableTyping {
		t.Error("Instagram typing indicators are on")
	}
	checkBackfill("Instagram", instagram.Config.ThreadBackfill.BatchCount, instagram.Config.ThreadBackfill.BatchDelay, instagram.Config.MinFullReconnectIntervalSeconds)
	// Instagram's own switch for backfill: zero and one batch both mean off.
	if instagram.Config.ThreadBackfill.Enabled() != (metaThreadBackfillBatches > 1) {
		t.Errorf("Instagram backfill enabled = %v with %d batches", instagram.Config.ThreadBackfill.Enabled(), metaThreadBackfillBatches)
	}
}

// Whatsmeow sends a person's typing or presence only when asked to, and
// upstream has no setting that stops a typing event from sending it. What
// stops it is that the runtime never raises one: nothing in it calls the send
// or queues a Matrix typing event. This reads the runtime's own source, so
// adding a typing or presence path means changing this test on purpose (C130,
// research R5).
func TestRuntimeHasNoPathThatSendsPresenceOrTyping(t *testing.T) {
	forbidden := map[string]string{
		"SendPresence":            "marks the account online or offline",
		"SendChatPresence":        "sends a typing indicator to a chat",
		"SubscribePresence":       "asks to see a contact's presence",
		"QueueMatrixEvent":        "feeds Matrix typing, receipts and viewing events to the bridge",
		"HandleMatrixTyping":      "sends a typing indicator",
		"HandleMatrixViewingChat": "marks the account online",
		"PairPhone":               "names the device on the phone-number path (C130: upstream's name, unchanged)",
		"SetOSInfo":               "names the device on the QR path",
	}
	for _, directory := range []string{".", "../localmatrix", "../sync"} {
		files, err := filepath.Glob(filepath.Join(directory, "*.go"))
		if err != nil {
			t.Fatal(err)
		}
		for _, file := range files {
			if strings.HasSuffix(file, "_test.go") {
				continue
			}
			parsed, err := parser.ParseFile(token.NewFileSet(), file, nil, 0)
			if err != nil {
				t.Fatal(err)
			}
			ast.Inspect(parsed, func(node ast.Node) bool {
				if selector, ok := node.(*ast.SelectorExpr); ok {
					if why, bad := forbidden[selector.Sel.Name]; bad {
						t.Errorf("%s calls %s, which %s", file, selector.Sel.Name, why)
					}
				}
				return true
			})
		}
	}
}

// The phone-number path names the device "Chrome (Linux)" and the Chrome
// client type, hard-coded upstream; C130 keeps that name unchanged, as
// Beeper's bridges do. The runtime opens only the phone flow, so the name is
// the one in the pinned mautrix-whatsapp. A version bump that changes it
// fails here for review.
func TestPhonePairingUsesTheUpstreamBrowserStyleDeviceName(t *testing.T) {
	output, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}}", "go.mau.fi/mautrix-whatsapp").Output()
	if err != nil {
		t.Fatalf("locate the pinned mautrix-whatsapp: %v", err)
	}
	source, err := os.ReadFile(filepath.Join(strings.TrimSpace(string(output)), "pkg", "connector", "login.go"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(source), `PairPhone(pairCtx, input["phone_number"], true, whatsmeow.PairClientChrome, "Chrome (Linux)")`) {
		t.Error(`upstream's phone pairing no longer names the device "Chrome (Linux)" with PairClientChrome`)
	}
	if strings.Count(string(source), "PairPhone(") != 1 {
		t.Error("upstream pairs by phone number in more than one place")
	}
}
