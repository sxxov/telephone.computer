package account

import (
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/canon"
)

// Unlinking an account of 500 chats, each a portal with a room as bridgev2 makes them, which its cleanup deletes one
// by one, each through the Matrix side's erase. The budget is 2 s an unlink on the Mac.
func BenchmarkUnlinkingAnAccountOf500Chats(b *testing.B) {
	for b.Loop() {
		b.StopTimer()
		u := startUnlinking(b, 500)
		if made, err := u.bridge.GetAllPortalsWithMXID(b.Context()); err != nil || len(made) != 500 {
			b.Fatalf("the bench made %d portals with rooms (%v); want 500", len(made), err)
		}
		key := canon.FormatAccountKey("testnet", string(u.login.ID))
		b.StartTimer()
		if _, err := u.service.Unlink(b.Context(), &corev1.UnlinkRequest{AccountKey: key}); err != nil {
			b.Fatal(err)
		}
		b.StopTimer()
		if left, err := u.bridge.GetAllPortalsWithMXID(b.Context()); err != nil || len(left) != 0 {
			b.Fatalf("%d portals are left after the unlink (%v); want none", len(left), err)
		}
		b.StartTimer()
	}
}
