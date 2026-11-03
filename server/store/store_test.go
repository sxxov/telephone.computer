package store_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"telephone.computer/server/store"
)

var boot = time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)

func TestTheMarkerSurvivesAReboot(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	first, err := store.Open(t.Context(), dir, boot, keep)
	if err != nil {
		t.Fatal(err)
	}
	written, err := first.Marker()
	if err != nil || first.Close() != nil {
		t.Fatal(err)
	}
	second, err := store.Open(t.Context(), dir, boot.Add(time.Hour), keep)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = second.Close() })
	read, err := second.Marker()
	if err != nil {
		t.Fatal(err)
	}
	if string(read) != string(written) || !strings.Contains(string(read), "created 2026-11-04T09:00:00Z") {
		t.Fatalf("the second boot reads %q, want the first boot's %q", read, written)
	}
}

func TestBootFailsWithoutTheVolume(t *testing.T) {
	t.Parallel()
	_, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "unmounted"), boot, keep)
	if err == nil || !strings.Contains(err.Error(), "is the volume mounted") {
		t.Fatalf("Open without the data directory: %v, want a failure naming the volume", err)
	}
}

// A file that cannot be migrated fails the boot, naming the file, so a deploy with it never serves.
func TestBootFailsOnAFileItCannotMigrate(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	tenants := filepath.Join(dir, "tenants")
	bad := filepath.Join(tenants, "00000000-0000-4000-8000-000000000002.db")
	if err := os.Mkdir(tenants, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bad, []byte(strings.Repeat("not a database ", 512)), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := store.Open(t.Context(), dir, boot, keep)
	if err == nil || !strings.Contains(err.Error(), bad) {
		t.Fatalf("Open over a corrupt tenant file: %v, want a failure naming it", err)
	}
}

// Every file records what it applied, so the next boot applies nothing and only checks.
func TestASecondBootAppliesNothing(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "tenants"), 0o700); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"} {
		if err := os.WriteFile(filepath.Join(dir, "tenants", id+".db"), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	first, err := store.Open(t.Context(), dir, boot, keep)
	if err != nil || first.Close() != nil {
		t.Fatal(err)
	}
	second, err := store.Open(t.Context(), dir, boot, keep)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = second.Close() })
	if first.Tenants != 2 || first.Applied == 0 || second.Tenants != 2 || second.Applied != 0 {
		t.Fatalf("boots migrated %d files applying %d, then %d applying %d; want 2 files, then nothing applied",
			first.Tenants, first.Applied, second.Tenants, second.Applied)
	}
}
