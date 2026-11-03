package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMarkerSurvivesReboot(t *testing.T) {
	marker := filepath.Join(t.TempDir(), markerName)
	first := time.Date(2026, 11, 3, 1, 0, 0, 0, time.UTC)
	if err := ensureMarker(marker, first); err != nil {
		t.Fatal(err)
	}
	written, err := os.ReadFile(marker)
	if err != nil {
		t.Fatal(err)
	}
	if err := ensureMarker(marker, first.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}

	status, body := getHealthz(t, marker, first.Add(time.Hour))
	if status != http.StatusOK {
		t.Fatalf("status %d, want 200", status)
	}
	want := string(written) + "booted 2026-11-03T02:00:00Z\n"
	if body != want || !strings.Contains(body, "created 2026-11-03T01:00:00Z") {
		t.Fatalf("body %q, want %q from the first boot", body, want)
	}
}

func TestBootFailsWithoutTheVolume(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "unmounted", markerName)
	if err := ensureMarker(marker, time.Now()); err == nil {
		t.Fatal("ensureMarker created the marker without its data directory")
	}
}

func TestHealthzFailsWhenTheMarkerIsGone(t *testing.T) {
	marker := filepath.Join(t.TempDir(), markerName)
	if err := ensureMarker(marker, time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(marker); err != nil {
		t.Fatal(err)
	}
	if status, _ := getHealthz(t, marker, time.Now()); status != http.StatusServiceUnavailable {
		t.Fatalf("status %d, want 503", status)
	}
}

func getHealthz(t *testing.T, marker string, boot time.Time) (int, string) {
	t.Helper()
	rec := httptest.NewRecorder()
	routes(marker, boot).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	body, err := io.ReadAll(rec.Result().Body)
	if err != nil {
		t.Fatal(err)
	}
	return rec.Code, string(body)
}
