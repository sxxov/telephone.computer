//go:build unix

package bridge

import (
	"os"
	"path/filepath"
	"reflect"
	"syscall"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/killer"
)

// A send whose dispatch had begun when the process died is unknown once core.sqlite opens again: the network may have
// it or not. A send the network had answered keeps the answer. It runs on the real clock, as Killed does.
func TestASendTheProcessDiedDispatchingIsUnknownAtTheNextStart(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	killer.Killed(t, dir, func(t testing.TB, dir string) {
		s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		upstream, err := store.OpenNetwork(filepath.Join(dir, "network.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		sends := 0
		b, err := start(t.Context(), s, upstream, &network{send: func(*bridgev2.MatrixMessage) (
			*bridgev2.MatrixMessageResponse, error,
		) {
			if sends++; sends == 2 {
				// The second send is on its way to the network when the process dies.
				if err := syscall.Kill(os.Getpid(), syscall.SIGKILL); err != nil {
					t.Error(err)
				}
				select {}
			}
			return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "s1", SenderID: me.Sender,
				Timestamp: at(9)}}, nil
		}})
		if err != nil {
			t.Fatal(err)
		}
		if err := b.send(sent(dm, "m1", alice, 1, text("hi"))); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 9, "hello"); err != nil {
			t.Fatal(err)
		}
		if err := b.sendFromApp(t.Context(), dm, 10, "bye"); err != nil {
			t.Fatal(err)
		}
		t.Error("the process survived its second send")
	})
	s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	got, err := (&bridged{store: s}).read(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	want := []coredb.Message{received("m1", 1, "hi"), fromApp("s1", 9, "hello"),
		with(pending(10, "bye"), func(m *coredb.Message) { m.Status = corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN })}
	if !reflect.DeepEqual(got.parts, want) {
		t.Errorf("parts %+v; want %+v", got.parts, want)
	}
}
