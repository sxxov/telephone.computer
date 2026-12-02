package config_test

import (
	"fmt"
	"go/build"
	"maps"
	"os"
	"path/filepath"
	"runtime/debug"
	"slices"
	"strings"
	"testing"
	"text/template"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow/types"
	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"

	"telephone.computer/core/harness/golden"
	"telephone.computer/core/networks/whatsapp/config"
)

// The WhatsApp network's config differs from upstream's example config, bridgev2's and mautrix-whatsapp's, only as
// testdata/upstream.diff shows: a line per value, upstream's then ours. An upstream bump that changes a default changes
// the golden, so review reads it. bridgev2's sections that are a homeserver's or an appservice's, which the core
// has none of, are left out.
func TestTheConfigDiffersFromUpstreamsExampleAsTheGoldenShows(t *testing.T) {
	name := (&connector.WhatsAppConnector{}).GetName()
	example := template.Must(template.New("example").Delims("$<<", ">>").Parse(readBridgeExample(t)))
	var rendered strings.Builder
	if err := example.Execute(&rendered, name); err != nil {
		t.Fatal(err)
	}
	var upstream bridgeconfig.Config
	if err := yaml.Unmarshal([]byte(rendered.String()), &upstream); err != nil {
		t.Fatal(err)
	}
	upstream.Bridge.Backfill = upstream.Backfill // as mxmain gives bridgev2 the top-level section
	var upstreamNetwork connector.Config
	if err := yaml.Unmarshal([]byte(connector.ExampleConfig), &upstreamNetwork); err != nil {
		t.Fatal(err)
	}
	was := flatten(t, map[string]any{"bridge": upstream.Bridge, "network": upstreamNetwork})
	is := flatten(t, map[string]any{"bridge": config.BuildBridge(), "network": config.BuildNetwork()})
	var diff strings.Builder
	keys := maps.Clone(was)
	maps.Copy(keys, is)
	for _, key := range slices.Sorted(maps.Keys(keys)) {
		if was[key] != is[key] {
			fmt.Fprintf(&diff, "%s: %s -> %s\n", key, readValue(was, key), readValue(is, key))
		}
	}
	golden.Check(t, "testdata/upstream.diff", []byte(diff.String()))
}

// flatten is config as YAML writes it, a value per dotted key.
func flatten(t *testing.T, config map[string]any) map[string]string {
	written, err := yaml.Marshal(config)
	if err != nil {
		t.Fatal(err)
	}
	var tree map[string]any
	if err := yaml.Unmarshal(written, &tree); err != nil {
		t.Fatal(err)
	}
	flat := map[string]string{}
	var walk func(prefix string, v any)
	walk = func(prefix string, v any) {
		if m, ok := v.(map[string]any); ok && len(m) > 0 {
			for k, child := range m {
				walk(prefix+"."+k, child)
			}
			return
		}
		value, err := yaml.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		flat[prefix[1:]] = strings.TrimSpace(strings.ReplaceAll(string(value), "\n", " "))
	}
	walk("", tree)
	return flat
}

// readValue returns config's value at key, or "(unset)" when it has none there.
func readValue(config map[string]string, key string) string {
	if v, ok := config[key]; ok {
		return v
	}
	return "(unset)"
}

// readBridgeExample returns bridgev2's example config, a template of the network's name, from the mautrix-go the test
// was built with: core/go.mod's copy of it while a patch is carried (§5.3), else the module cache's. mxmain, which
// embeds it, needs libolm's C, which the core never builds.
func readBridgeExample(t *testing.T) string {
	const module = "maunium.net/go/mautrix"
	info, _ := debug.ReadBuildInfo()
	var dir string
	for _, dep := range info.Deps {
		switch {
		case dep.Path != module:
		case dep.Replace != nil:
			// The repository builds as go.work's workspace, whose folder a replace's path is relative to.
			dir = filepath.Join("../../../..", dep.Replace.Path)
		default:
			dir = filepath.Join(build.Default.GOPATH, "pkg", "mod", dep.Path+"@"+dep.Version) // Go's default cache
		}
	}
	example, err := os.ReadFile(filepath.Join(dir, "bridgev2", "matrix", "mxmain", "example-config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	return string(example)
}

// People are named as CH-2 says WhatsApp names them, the saved name first, through upstream's own formatting.
func TestAPersonIsNamedAsWhatsAppNamesThem(t *testing.T) {
	t.Parallel()
	network := config.BuildNetwork()
	number := types.NewJID("15550000002", types.DefaultUserServer)
	hidden := types.NewJID("100000000000002", types.HiddenUserServer)
	for name, tc := range map[string]struct {
		jid     types.JID
		contact types.ContactInfo
		want    string
	}{
		"a saved contact, by their saved name": {jid: number,
			contact: types.ContactInfo{FullName: "Aisyah Rahman", PushName: "Ais", BusinessName: "Ais Bakes"},
			want:    "Aisyah Rahman"},
		"an unsaved business, by its name": {jid: number,
			contact: types.ContactInfo{PushName: "Ais", BusinessName: "Ais Bakes"}, want: "Ais Bakes"},
		"an unsaved person, by their number and their own name": {jid: number,
			contact: types.ContactInfo{PushName: "Ais"}, want: "+15550000002 ~Ais"},
		"an unsaved person who gave no name, by their number": {jid: number, want: "+15550000002"},
		"a person whose number is hidden, by their own name": {jid: hidden,
			contact: types.ContactInfo{PushName: "Ais"}, want: "~Ais"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := network.FormatDisplayname(tc.jid, "", tc.contact); got != tc.want {
				t.Errorf("named %q; want %q", got, tc.want)
			}
		})
	}
}
