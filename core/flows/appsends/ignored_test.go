package appsends_test

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

func TestAnIgnoredAttachmentFailsPermanentlyAndItsStagedCopyGoes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &network.PortalDeletingClient{} }}
		c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})
		user, err := testnet.FindBridge().GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		account, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "account"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		portal := networkid.PortalKey{ID: "contact", Receiver: account.ID}
		open := &simplevent.PreConvertedMessage{ID: "m1", EventMeta: simplevent.EventMeta{
			Type: bridgev2.RemoteEventMessage, PortalKey: portal,
			Sender: bridgev2.EventSender{Sender: "contact"}, Timestamp: time.Now(), CreatePortal: true,
		}, Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
			Content: &event.MessageEventContent{MsgType: event.MsgText, Body: sink.Sentinel}}}}}
		if result := account.QueueRemoteEvent(open); !result.Success {
			t.Fatalf("the test chat did not open: %v", result.Error)
		}
		path := filepath.Join(dir, "document.bin")
		if err := os.WriteFile(path, []byte(sink.Sentinel), 0o600); err != nil {
			t.Fatal(err)
		}
		key := canon.FormatChatKey("testnet", "account", "contact")
		response, err := c.Services.Chat.SendAttachment(t.Context(), &corev1.SendAttachmentRequest{
			ChatKey: key, Kind: corev1.AttachmentKind_ATTACHMENT_KIND_FILE, Path: path, FileName: "document.bin",
			MimeType: "application/octet-stream",
		})
		if err != nil || response.GetQueued() == nil {
			t.Fatalf("SendAttachment did not queue the file: %v", err)
		}
		synctest.Wait()
		a := appSends{t: t, core: c, chat: key}
		status := a.readRowStatus(response.GetQueued().GetKey())
		if status != corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT {
			t.Errorf("the ignored send is %s, want permanently failed", status)
		}
		if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("the app's file remains after queuing: %v", err)
		}
		if files, err := os.ReadDir(filepath.Join(dir, "sending")); err != nil || len(files) != 0 {
			t.Errorf("the outbox has %d staged files after the ignored send: %v", len(files), err)
		}
	})
}
