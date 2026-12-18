package core

import (
	"io"
	"log"
	"log/slog"
	"reflect"
	"strings"
	"sync"
	"testing"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/account"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/network"
	"telephone.computer/shared/harness/sink"
)

// New serves every service: a field of Services left unset would compile, and panic on the app's first call to it.
func TestNewServesEveryService(t *testing.T) {
	t.Parallel()
	services := reflect.ValueOf(New(nil, nil, nil).Services)
	for i := range services.NumField() {
		if services.Field(i).IsNil() {
			t.Errorf("Services.%s is unset", services.Type().Field(i).Name)
		}
	}
}

// No service but the lifecycle holds the bridge or its Matrix side: each loads them per call (LoadBridge, LoadMatrix),
// so after the lifecycle's RestartBridge swaps the bridge, every read reaches the new one. A link run holds the bridge
// it links on, and the restart ends every run (account's Close) before it stops that bridge.
func TestNoServiceKeepsTheBridgeAcrossARestart(t *testing.T) {
	t.Parallel()
	services := reflect.ValueOf(New(nil, nil, nil).Services)
	for i := range services.NumField() {
		name := services.Type().Field(i).Name
		if name == "Lifecycle" {
			continue
		}
		if path := findHeldBridge(services.Field(i).Elem().Type(), name, map[reflect.Type]bool{}); path != "" {
			t.Errorf("%s holds the bridge across a restart", path)
		}
	}
}

// findHeldBridge returns the path, under path, of a field a value of typ holds the bridge or its Matrix side in, or ""
// for none. It follows pointers, containers and structs; a function value loads per call, and seen ends a cycle.
func findHeldBridge(typ reflect.Type, path string, seen map[reflect.Type]bool) string {
	if typ == reflect.TypeFor[*bridgev2.Bridge]() || typ == reflect.TypeFor[*bridge.Connector]() {
		return path
	}
	if seen[typ] {
		return ""
	}
	seen[typ] = true
	// A scalar holds nothing, a function value loads per call, and a channel or an interface names no type to follow.
	kind := typ.Kind()
	if kind == reflect.Pointer || kind == reflect.Slice || kind == reflect.Array {
		return findHeldBridge(typ.Elem(), path, seen)
	}
	if kind == reflect.Map {
		if held := findHeldBridge(typ.Key(), path, seen); held != "" {
			return held
		}
		return findHeldBridge(typ.Elem(), path, seen)
	}
	if kind != reflect.Struct {
		return ""
	}
	for i := range typ.NumField() {
		field := typ.Field(i)
		if typ == reflect.TypeFor[account.Service]() && field.Name == "runs" {
			continue
		}
		if held := findHeldBridge(field.Type, path+"."+field.Name, seen); held != "" {
			return held
		}
	}
	return ""
}

type loggingNetwork struct {
	*network.Connector
	output   *sink.Writer
	warnings string
}

func (n *loggingNetwork) Init(br *bridgev2.Bridge) {
	// Bridge initialization precedes migrations, whose slow transactions can log the same scrubbed warning.
	before := len(n.output.String())
	slog.Warn(sink.Sentinel)
	br.Log.Warn().Str("body", sink.Sentinel).Msg(sink.Sentinel)
	n.warnings += n.output.String()[before:]
	n.Connector.Init(br)
}

// New installs process-wide defaults, so this test runs alone and restores them before other tests run.
func TestCoreStartupDropsContentFromBridgeAndDefaultLogs(t *testing.T) {
	previous, output, flags := slog.Default(), log.Writer(), log.Flags()
	slog.SetDefault(slog.New(slog.DiscardHandler))
	defaultLog = sync.Once{}
	out := sink.New(t)
	logOutput = out
	t.Cleanup(func() {
		slog.SetDefault(previous)
		log.SetOutput(output)
		log.SetFlags(flags)
		defaultLog = sync.Once{}
		logOutput = io.Discard
	})
	connector := &loggingNetwork{Connector: &network.Connector{ID: "testnet"}, output: out}
	c := New(app.Host{}.Serve(), nil, &bridge.Network{Connector: connector})
	if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
	before := len(out.String())
	log.Print(sink.Sentinel)
	slog.Info(sink.Sentinel)
	prints := out.String()[before:]

	const defaultMessage = "other code logged; its text is dropped"
	for _, want := range []struct {
		logs  string
		line  string
		count int
	}{
		{connector.warnings, sink.FormatLine(slog.LevelWarn, defaultMessage) + "}", 1},
		{connector.warnings, sink.FormatLine(slog.LevelWarn, bridge.UpstreamLogMessage) + "}", 1},
		{prints, sink.FormatLine(slog.LevelInfo, defaultMessage) + "}", 2},
	} {
		if count := strings.Count(want.logs, want.line); count != want.count {
			t.Fatalf("found %d occurrences of %s, want %d", count, want.line, want.count)
		}
		sink.Clean(t, out, want.line)
	}
}
