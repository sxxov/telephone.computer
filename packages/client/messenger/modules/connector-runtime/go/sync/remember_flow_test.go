package sync

import (
	"bytes"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestARememberWindowThatFailsAsInvalidIsBuiltAgainAfterTheTargetChanged(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 3, setup: func(api *fakeAPI) {
		api.addRemember("r1", testChat, "m1")
		api.failRemember("invalid_window")
	}})
	// The worker refuses the first window; the item waits out its backoff.
	awaitStatus(t, rig.hints, func() bool {
		state, attempts, err := rig.row("remember:r1")
		return err == nil && state == "queued" && attempts == 1
	})
	if jobs := rig.api.rememberJobs(); len(jobs) != 1 || jobs[0].Finished {
		t.Fatalf("remember jobs after the refusal = %+v", jobs)
	}
	// The target is edited meanwhile: the next attempt builds the window as it is now.
	insertEdit(t, rig.db, "m1", "rev-2", "edited text", time.Now().UTC())
	advanceUntil(t, rig.clock, time.Second, func() bool {
		jobs := rig.api.rememberJobs()
		return len(jobs) == 2 && jobs[1].Finished && itemsIn(t, rig.db, "done") == 2
	})
	jobs := rig.api.rememberJobs()
	want := []string{"message:text 0", "message:text 1", "edit:edited text"}
	if len(jobs[1].Windows) != 1 || !slices.Equal(jobs[1].Windows[0], want) {
		t.Fatalf("the window after the edit = %v, want %v", jobs[1].Windows, want)
	}
	if state, attempts := rig.item("remember:r1"); state != "done" || attempts != 1 {
		t.Fatalf("remember item = %s after %d attempts", state, attempts)
	}
	if remember, _ := rig.api.windowPosts(); remember != 2 {
		t.Fatalf("remember windows requested %d times", remember)
	}
}

func TestRememberLogsCarryIDsAndCountsNeverMessageText(t *testing.T) {
	var logged logRecorder
	rig := startRememberWith(t, rememberOptions{saved: 3,
		text:   func(index int) string { return fmt.Sprintf("%s %d", messageText, index) },
		setup:  func(api *fakeAPI) { api.addRemember("r1", testChat, "m2") },
		config: func(cfg *Config) { cfg.Log = logged.log },
	})
	rig.awaitDone(2)
	rig.service.Stop()
	events := map[string]bool{}
	var out bytes.Buffer
	for _, line := range logged.snapshot() {
		events[line.event] = true
		for key, value := range line.fields {
			if !logFieldNames[key] || !keptValue(value) {
				t.Errorf("%s: field %s=%v would be dropped by the log allowlist", line.event, key, value)
			}
		}
		for _, fragment := range messageFragments {
			if strings.Contains(fmt.Sprint(line.fields), fragment) {
				t.Errorf("%s logged message text: %v", line.event, line.fields)
			}
		}
		JSONLog(&out)(line.event, line.fields)
	}
	for _, event := range []string{"sync.remember_learned", "sync.remember_streamed", "sync.item_done"} {
		if !events[event] {
			t.Errorf("no %s line; logged %v", event, events)
		}
	}
	for _, fragment := range messageFragments {
		if strings.Contains(out.String(), fragment) {
			t.Fatalf("the JSON log carries message text:\n%s", out.String())
		}
	}
}

func TestAListAnsweredUnauthenticatedHaltsTheService(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 0, config: func(cfg *Config) { cfg.Session = "session=ended" }})
	awaitStatus(t, rig.hints, func() bool { return stateOf(rig.service) == "signed_out" })
	// Halted, it asks nothing more and arms no timer; the hint leaves a signed-out service as it is.
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	if rig.clock.waiting() || stateOf(rig.service) != "signed_out" {
		t.Fatalf("a halted service polls: timer %v, state %s", rig.clock.waiting(), stateOf(rig.service))
	}
}

// The API answers the remember list that the phone is not registered. FT-03 does
// not halt on that answer: the device fact registers the phone again at once and
// the list is asked again. An API that keeps saying so after the phone was
// registered, as this one does, is asked on the service's backoff (1 s, then
// 2 s), not in a loop, and the app's hint lifts the wait. (Before FT-03 the
// service halted at the first answer and asked nothing until the hint.)
func TestAListThatKeepsSayingThePhoneIsUnregisteredIsAskedOnTheBackoffUntilTheAppsHint(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 1, setup: func(api *fakeAPI) {
		api.remember.listKind = "device_registration_required"
		api.addRemember("r1", testChat, "m0")
	}})
	listedAndHalted := func(lists int) bool {
		return rig.listed() == lists && stateOf(rig.service) == "device_unregistered"
	}
	// The first answer registers the phone again at once; the answer that follows it waits a second.
	awaitStatus(t, rig.hints, func() bool { return listedAndHalted(2) })
	frozen := rig.clock.Now()
	awaitTimer(t, rig.clock, time.UnixMilli(millis(frozen)+time.Second.Milliseconds()))
	if got := rig.listed(); got != 2 {
		t.Fatalf("%d lists before the first wait ended", got)
	}
	// The wait ends: one more registration and one more list, whose answer waits twice as long. A
	// pass that was already running when the clock moved sets its timer a millisecond out, so the
	// clock keeps moving in milliseconds until the third list is answered.
	rig.clock.Advance(time.Second)
	advanceUntil(t, rig.clock, time.Millisecond, func() bool { return listedAndHalted(3) })
	if got := rig.listed(); got != 3 {
		t.Fatalf("%d lists after the first wait ended, want one more", got)
	}
	// The phone registers and the app says so: the request is learned and worked with the live window.
	rig.api.mu.Lock()
	rig.api.remember.listKind = ""
	rig.api.mu.Unlock()
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	rig.awaitDone(2)
	if jobs := rig.api.rememberJobs(); len(jobs) != 1 || !jobs[0].Finished {
		t.Fatalf("remember jobs = %+v", jobs)
	}
}
