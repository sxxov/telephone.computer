package sync

import (
	"bytes"
	"database/sql"
	"strings"
	"testing"
	"time"
)

func deviceStep(t *testing.T, db *sql.DB) int {
	t.Helper()
	var step int
	if err := db.QueryRow(`SELECT step FROM sync_setup_fact WHERE fact = 'device_registered'`).Scan(&step); err != nil {
		t.Fatal(err)
	}
	return step
}

// The account revoked this installation, and a revoked installation stays
// revoked: the service registers under the next id derived from it, and
// remembers where it got to, so a restart asks only once.
func TestARevokedInstallationRegistersUnderASuccessorAndARestartRemembersIt(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.revokeInstallation(testInstallation)
	first := successorID(testInstallation, 1)
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	if got := api.deviceRequests(); len(got) != 2 || got[0] != testInstallation || got[1] != first {
		t.Fatalf("device requests = %v, want the revoked id then its successor", got)
	}
	if first == testInstallation || len(first) != 36 || first[14] != '4' {
		t.Fatalf("successor id %q is not a fresh UUID", first)
	}
	if step := deviceStep(t, db); step != 1 {
		t.Fatalf("recorded step = %d", step)
	}
	service.Stop()
	store.SetChangeNotifier(nil)
	_, hints = startTestService(t, testConfig(db, api, clock), store)
	waitUntil(t, func() bool { return len(api.deviceRequests()) == 3 })
	// A device already done is not asked again, so the only new request is the start's confirmation.
	if got := api.deviceRequests(); got[2] != first {
		t.Fatalf("after a restart the service asked for %v", got[2:])
	}
	_ = hints
}

// Every network's service ends on one device without asking the others: the
// one that finds the session bound to a device it did not register tries the
// successor the first one registered.
func TestEveryNetworksServiceEndsOnTheSameDevice(t *testing.T) {
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.revokeInstallation(testInstallation)
	dbA, storeA := openTestStore(t)
	dbB, storeB := openTestStore(t)
	_, hintsA := startTestService(t, testConfig(dbA, api, clock), storeA)
	awaitFact(t, hintsA, dbA, clock, FactDeviceRegistered, StateDone, "")
	_, hintsB := startTestService(t, testConfig(dbB, api, clock), storeB)
	awaitFact(t, hintsB, dbB, clock, FactDeviceRegistered, StateDone, "")
	api.mu.Lock()
	registered := len(api.device.registered)
	api.mu.Unlock()
	if registered != 1 || deviceStep(t, dbA) != 1 || deviceStep(t, dbB) != 1 {
		t.Fatalf("devices registered = %d, steps %d and %d", registered, deviceStep(t, dbA), deviceStep(t, dbB))
	}
}

// A person who revoked this installation again and again is asked to sign in
// again, not retried on a timer; a hard trigger goes on from where it got to.
func TestAnInstallationRevokedPastTheSuccessorBoundNeedsTheUser(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	for depth := range deviceSuccessorMax + 1 {
		api.revokeInstallation(successorID(testInstallation, depth))
	}
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	fact := awaitFact(t, hints, db, clock, FactDeviceRegistered, StateNeedsUser, codeDeviceRevoked)
	if fact.Budget != 0 || fact.Stuck || len(api.deviceRequests()) != deviceSuccessorMax+1 {
		t.Fatalf("device fact = %+v after %d requests", fact, len(api.deviceRequests()))
	}
	assertNoPolling(t, clock, api)
	service.Resume()
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	if got := api.deviceRequests(); got[len(got)-1] != successorID(testInstallation, deviceSuccessorMax+1) {
		t.Fatalf("the service went on with %v", got[deviceSuccessorMax+1:])
	}
}

// Without an installation id the device fact cannot run, says so, and asks
// the API nothing; the next start with one is what changes that.
func TestAServiceWithoutAnInstallationIdFailsTheDeviceFactWithoutAsking(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	cfg := testConfig(db, api, clock)
	cfg.Installation = ""
	_, hints := startTestService(t, cfg, store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateFailing, codeInstallationMissing)
	if len(api.deviceRequests()) != 0 {
		t.Fatalf("device requests %v", api.deviceRequests())
	}
	assertNoPolling(t, clock, api)
}

// The log lines of the checklist carry fact states and codes, never the
// installation id, the session or the phone's model.
func TestTheChecklistLogsCarryNoIdentity(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.revokeInstallation(testInstallation)
	var out bytes.Buffer
	cfg := testConfig(db, api, clock)
	cfg.Log = JSONLog(&out)
	service, hints := startTestService(t, cfg, store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	service.Resume()
	service.Stop()
	for _, secret := range []string{testInstallation, successorID(testInstallation, 1), "session=token", "Test Phone"} {
		if strings.Contains(out.String(), secret) {
			t.Fatalf("the log carries %q:\n%s", secret, out.String())
		}
	}
	if !strings.Contains(out.String(), "sync.device_registered") {
		t.Fatalf("the device registration is not logged:\n%s", out.String())
	}
}

// A session bound to a device this phone is not asks the person to sign in
// again: no installation id of this phone's reaches that device, however many
// successors the service derives, and nothing retries on a timer.
func TestASessionBoundToAnotherDeviceNeedsTheUserToSignInAgain(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.mu.Lock()
	api.device.bound = "installation-of-another-phone"
	api.mu.Unlock()
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	fact := awaitFact(t, hints, db, clock, FactDeviceRegistered, StateNeedsUser, codeSessionBoundElsewhere)
	if fact.Budget != 0 || fact.Stuck || len(api.deviceRequests()) != deviceSuccessorMax+1 {
		t.Fatalf("device fact = %+v after %d requests", fact, len(api.deviceRequests()))
	}
	assertNoPolling(t, clock, api)
}

// The phone's model goes to the API trimmed and within its bound, so Settings
// lists the device by it; a model of only spaces is not sent.
func TestTheDeviceModelIsTrimmedAndBounded(t *testing.T) {
	long := strings.Repeat("Pixel ", 20)
	if got := deviceModel("  Pixel 8  "); got != "Pixel 8" {
		t.Fatalf("model = %q", got)
	}
	if got := deviceModel(long); len(got) > deviceModelMax || !strings.HasPrefix(long, got) || strings.TrimSpace(got) != got {
		t.Fatalf("a long model = %q", got)
	}
	// A cut through a multi-byte character drops the whole character.
	if got := deviceModel(strings.Repeat("x", deviceModelMax-1) + "é"); got != strings.Repeat("x", deviceModelMax-1) {
		t.Fatalf("a model cut through a character = %q", got)
	}
	if deviceModel("   ") != "" {
		t.Fatal("a blank model was kept")
	}
}

// The account revokes this installation while the service runs, and the next
// upload is answered device_registration_required: the device fact derives the
// successor, registers under it and the upload goes on, with no app involved.
func TestADeviceRevokedMidRunIsRegisteredAgainUnderASuccessor(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	api.revokeInstallation(testInstallation)
	api.mu.Lock()
	api.device.bound, api.unregisteredDevice = "", true
	api.mu.Unlock()
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	release := "DELETE " + chatPath(testChat.Key(), "/upload-lock")
	advanceUntil(t, clock, 10*time.Second, func() bool { return itemsIn(t, db, "done") == 1 && api.count(release) == 1 })
	successor := successorID(testInstallation, 1)
	if got := api.deviceRequests(); len(got) != 3 || got[1] != testInstallation || got[2] != successor {
		t.Fatalf("device requests = %v, want the registration, the revoked id again, then its successor", got)
	}
	if step := deviceStep(t, db); step != 1 {
		t.Fatalf("recorded step = %d", step)
	}
}
