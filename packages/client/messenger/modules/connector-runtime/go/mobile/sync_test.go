package mobile

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTheKeychainSessionRecordBecomesACookieHeader(t *testing.T) {
	now := time.Date(2026, 10, 14, 9, 0, 0, 0, time.UTC)
	record := `{"__Secure-better-auth.session_token":{"value":"abc.def","expiresAt":` +
		`1800000000000},"expired":{"value":"x","expiresAt":1},"session_data":{"value":"y","expiresAt":null}}`
	header, err := sessionCookieHeader(record, now)
	if err != nil || header != "__Secure-better-auth.session_token=abc.def; session_data=y" {
		t.Fatalf("header = %q, %v", header, err)
	}
	if _, err := sessionCookieHeader(`{"a":{"value":"b;c=d","expiresAt":null}}`, now); err == nil {
		t.Fatal("a cookie value that would split the header was accepted")
	}
	if _, err := sessionCookieHeader(`not json`, now); err == nil {
		t.Fatal("an unreadable record was accepted")
	}
}

func TestSyncStatusIsReadThroughTheGeneratedBridge(t *testing.T) {
	path := filepath.Join(t.TempDir(), "instagram.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("instagram", path)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	request, _ := json.Marshal(map[string]string{"network": "instagram", "connectionId": runtime.connectionID,
		"generation": runtime.generation})
	answer, err := runtime.Call("readSyncStatus", string(request))
	if err != nil || !strings.Contains(answer, `"state":"stopped"`) {
		t.Fatalf("status before start = %s, %v", answer, err)
	}
	// The registration hint starts nothing: a stopped service stays stopped.
	if answer, err = runtime.Call("resumeSync", string(request)); err != nil || !strings.Contains(answer, `"state":"stopped"`) {
		t.Fatalf("hint before start = %s, %v", answer, err)
	}
	config := func(origin, timezone string) string {
		encoded, _ := json.Marshal(map[string]string{"origin": origin, "appVersion": "1.2.3", "timezone": timezone,
			"session": `{"session":{"value":"token","expiresAt":null}}`})
		return string(encoded)
	}
	if err := runtime.StartSync(config("https://api.example.test", "Mars/Olympus")); err == nil {
		t.Fatal("an unknown timezone was accepted")
	}
	if err := runtime.StartSync(config("ftp://api.example.test", "Asia/Kuala_Lumpur")); err == nil {
		t.Fatal("a non-HTTP origin was accepted")
	}
	// An unreachable local origin: the service runs and reports its state.
	if err := runtime.StartSync(config("http://127.0.0.1:9", "Asia/Kuala_Lumpur")); err != nil {
		t.Fatal(err)
	}
	answer, err = runtime.Call("readSyncStatus", string(request))
	if err != nil || !strings.Contains(answer, `"state":"running"`) {
		t.Fatalf("status after start = %s, %v", answer, err)
	}
	if answer, err = runtime.Call("resumeSync", string(request)); err != nil || !strings.Contains(answer, `"state":"running"`) {
		t.Fatalf("hint while running = %s, %v", answer, err)
	}
	foreign, _ := json.Marshal(map[string]string{"network": "instagram", "connectionId": runtime.connectionID,
		"generation": "other"})
	if _, err = runtime.Call("resumeSync", string(foreign)); err == nil {
		t.Fatal("a hint for another connector generation was accepted")
	}
	runtime.StopSync()
	if answer, _ = runtime.Call("readSyncStatus", string(request)); !strings.Contains(answer, `"state":"stopped"`) {
		t.Fatalf("status after stop = %s", answer)
	}
}
