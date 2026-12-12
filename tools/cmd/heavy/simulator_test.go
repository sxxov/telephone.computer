package main

import (
	"context"
	"io"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

func TestXcodeUsesTheSimulatorForItsSlot(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, slot, id string
		create         bool
	}{
		{name: "reuse the available device", slot: "0", id: "existing"},
		{name: "create the missing device", slot: "1", id: "created", create: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			heavy := makeSlots(t, makeDisk(0))
			heavy.Held = "/repo/.git/heavy/slot-" + tc.slot + ".lock"
			var ran []fixture.RunnerCall
			record := fixture.FakeRunner(t, &ran)
			run := func(ctx context.Context, spec command.Spec, name string, args ...string) error {
				if err := record(ctx, spec, name, args...); err != nil {
					return err
				}
				if name != "xcrun" {
					return nil
				}
				switch args[1] {
				case "list":
					_, err := io.WriteString(spec.Stdout, `{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-27-0":[
						{"name":"iPhone 17","udid":"shared"},{"name":"iPhone 17 slot 0","udid":"existing"}]}}`)
					return err
				case "create":
					_, err := io.WriteString(spec.Stdout, "created\n")
					return err
				default:
					t.Fatalf("unexpected simctl command %v", args)
					return nil
				}
			}
			var out strings.Builder
			job := Job{Slots: heavy, Out: &out, Run: run}
			args := []string{"xcodebuild", "test", "-scheme", "Media"}
			if code := job.RunInSlot(t.Context(), args, Options{Simulator: "iPhone 17"}); code != 0 {
				t.Fatalf("exit %d:\n%s", code, out.String())
			}
			want := [][]string{{"xcrun", "simctl", "list", "devices", "available", "--json"}}
			if tc.create {
				want = append(want, []string{"xcrun", "simctl", "create", "iPhone 17 slot " + tc.slot, "iPhone 17"})
			}
			want = append(want, append(args, "-destination", "platform=iOS Simulator,id="+tc.id))
			if !slices.EqualFunc(ran, want, func(call fixture.RunnerCall, args []string) bool {
				return slices.Equal(call.Args, args)
			}) {
				t.Errorf("commands = %v; want %v", ran, want)
			}
		})
	}
}
