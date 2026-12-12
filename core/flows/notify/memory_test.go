package notify_test

import (
	"context"
	"flag"
	"os"
	"path/filepath"
	"runtime"
	"runtime/pprof"
	"strconv"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/budget"
	"telephone.computer/core/harness/footprint"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/killer"
	"telephone.computer/shared/harness/sink"
)

// user is the account the fake's phone pairs the core to.
const user = "15550000001"

// What a child process does, named in its flags; a test run by hand does none of them.
var (
	childMode    = flag.String("memory.mode", "", "what the process the memory test measures does")
	childProfile = flag.String("memory.profile", "", "the file the process the memory test measures writes its heap to")
)

const (
	linkOnly    = "link"    // links the account and exits: the footprint a Wake starts from
	refreshWake = "refresh" // links, then runs a refresh Wake that receives a burst of messages
)

// burst is how many messages the phone sends while the refresh Wake holds its connections.
const burst = 10

// owners is how many of the live heap's largest owners the test logs.
const owners = 3

// backfillBackoff is bridgev2's backoff after a backfill queue's failed read, which outlasts the queue's stop.
const backfillBackoff = time.Minute

// limitedHeap is the soft heap limit a notification extension's core runs under, below budget.Phone so the runtime
// collects before iOS would kill the process.
const limitedHeap = "20MiB"

// A refresh Wake's peak memory footprint is measured against the notification extension's limit. iOS kills an extension
// on its physical footprint (the runtime, stacks, SQLite's cache and the live heap), which cumulative heap allocations
// do not measure, so each case runs the core in a process of its own under /usr/bin/time -l and reads the peak
// footprint there, with and without a soft heap limit, beside a process that only links (what the Wake adds is the
// difference). The numbers are logged, with the three largest owners of the live heap, and none is asserted against
// budget.Phone: the process also holds the fake WhatsApp and the harness, and lacks the extension's own host, so its
// footprint is within a few MiB of the real one either way, and a run's own spread is about 3 MiB. The extension's own
// number is the iPhone's to give.
func TestARefreshWakesPeakFootprintIsMeasuredAgainstTheExtensionsLimit(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name  string
		mode  string
		limit string // GOMEMLIMIT of the child
	}{
		{"linking alone, no limit", linkOnly, "off"},
		{"linking alone, limited", linkOnly, limitedHeap},
		{"a refresh Wake, no limit", refreshWake, "off"},
		{"a refresh Wake, limited", refreshWake, limitedHeap},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			profile := filepath.Join(killer.MakeParentDir(t), "heap.pprof")
			peak := footprint.Run(t, "TestTheProcessTheMemoryTestMeasures", tc.limit, "-memory.mode="+tc.mode,
				"-memory.profile="+profile)
			t.Logf("peak memory footprint %.1f MiB of %d MiB", float64(peak)/(1<<20), budget.Phone>>20)
			if tc.mode == refreshWake {
				t.Logf("the largest live heap owners:\n%s", footprint.ListHeapOwners(t, profile, owners))
			}
		})
	}
}

// TestTheProcessTheMemoryTestMeasures is the process the test above measures, and does nothing when run on its own.
// It links a core to the fake phone and, in refreshWake mode, wakes it as the notification extension does with no
// doorbell, while the phone sends a burst of messages.
func TestTheProcessTheMemoryTestMeasures(t *testing.T) {
	mode := *childMode
	if mode == "" {
		t.Skip("run by TestARefreshWakesPeakFootprintIsMeasuredAgainstTheExtensionsLimit")
	}
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhone(user)
		network := whatsapp.New()
		c := launch.StartCore(t, network, server, t.TempDir())
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
			// A backfill queue that Close stops mid-batch has its database closed under it and backs off before it
			// returns, which a bubble that ends over it calls a deadlock.
			time.Sleep(backfillBackoff)
		}()
		app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		synctest.Wait()
		if mode == linkOnly {
			writeHeap(t)
			return
		}
		// With no deadline the core disconnects at once, so the Wake starts from the connection the extension finds.
		if _, err := c.Services.Lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		woke := make(chan error)
		go func() {
			_, err := c.Services.Lifecycle.Wake(context.WithoutCancel(t.Context()),
				&corev1.WakeRequest{Deadline: timestamppb.New(time.Now().Add(time.Minute))})
			woke <- err
		}()
		synctest.Wait()
		own := types.JID{User: user + "0", Server: types.HiddenUserServer}
		for i := range burst {
			if err := server.ServePhoneMessage(handset.FindCompanion(), buildText(own, i)); err != nil {
				t.Fatalf("message %d: %v", i, err)
			}
		}
		synctest.Wait()
		// A burst that never arrived would measure a Wake that did nothing.
		chat := canon.FormatChatKey(network.Connector.GetName().NetworkID, user, string(waid.MakePortalID(own)))
		if rows := app.ReadTimeline(t, c.Services.Chat, chat); len(rows) != burst {
			t.Fatalf("the Wake stored %d of the phone's %d messages", len(rows), burst)
		}
		writeHeap(t)
		if err := <-woke; err != nil {
			t.Fatal(err)
		}
	})
}

// writeHeap writes the live heap to the file the parent named, once the garbage is collected, so what it lists is what
// the core holds.
func writeHeap(t *testing.T) {
	runtime.GC()
	out, err := os.Create(*childProfile)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := out.Close(); err != nil {
			t.Error(err)
		}
	}()
	if err := pprof.Lookup("heap").WriteTo(out, 0); err != nil {
		t.Fatal(err)
	}
}

// buildText returns the n-th text the account's phone sends to its own chat, own, by the account's LID.
func buildText(own types.JID, n int) *events.Message {
	text := &waE2E.Message{Conversation: proto.String(sink.Sentinel)}
	return &events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: own, Sender: own,
		IsFromMe: true, RecipientAlt: types.NewJID(user, types.DefaultUserServer)},
		ID: "3EB000000000000000" + strconv.Itoa(1000+n), Type: "text", Timestamp: time.Now()},
		Message: text, RawMessage: &waE2E.Message{
			DeviceSentMessage: &waE2E.DeviceSentMessage{DestinationJID: proto.String(own.String()), Message: text}}}
}
