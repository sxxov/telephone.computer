package mobile

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
)

// Golden tests for connector settings (C131). The effective configuration of
// each connector, read from a runtime opened the way the app opens it, is
// compared field by field with upstream's shipped defaults. It may differ only
// on a reviewed override list, and each entry says why. A difference that is
// not on the list fails, so does a list entry that no longer differs, and so
// does a field whose upstream default is missing from the example config.
// The failure this prevents: a zero-value setting nobody chose (zero initial
// conversations left the chat list empty).

// yamlName is a field's key in the config file, "" for a field the file never
// holds.
func yamlName(field reflect.StructField) string {
	name := strings.Split(field.Tag.Get("yaml"), ",")[0]
	if name == "-" || field.PkgPath != "" {
		return ""
	}
	return name
}

// configDifferences lists the yaml paths at which two configurations of the
// same type differ, each with both values.
func configDifferences(want, got reflect.Value, path string, differences map[string]string) {
	switch want.Kind() {
	case reflect.Struct:
		for index := 0; index < want.NumField(); index++ {
			name := yamlName(want.Type().Field(index))
			if name == "" {
				continue
			}
			configDifferences(want.Field(index), got.Field(index), joinPath(path, name), differences)
		}
	case reflect.Pointer:
		switch {
		case want.IsNil() && got.IsNil():
		case want.IsNil() || got.IsNil():
			differences[path] = fmt.Sprintf("upstream %v, effective %v", describe(want), describe(got))
		default:
			configDifferences(want.Elem(), got.Elem(), path, differences)
		}
	case reflect.Map, reflect.Slice:
		if !reflect.DeepEqual(want.Interface(), got.Interface()) {
			differences[path] = fmt.Sprintf("upstream %v, effective %v", describe(want), describe(got))
		}
	default:
		if want.Interface() != got.Interface() {
			differences[path] = fmt.Sprintf("upstream %v, effective %v", describe(want), describe(got))
		}
	}
}

func joinPath(path, name string) string {
	if path == "" {
		return name
	}
	return path + "." + name
}

func describe(value reflect.Value) string {
	if !value.IsValid() {
		return "absent"
	}
	if value.Kind() == reflect.Pointer && value.IsNil() {
		return "nil"
	}
	return fmt.Sprintf("%v", reflect.Indirect(value).Interface())
}

// requireReviewedOverrides fails on every difference that is not reviewed and
// on every reviewed entry that is stale or has no reason.
func requireReviewedOverrides(t *testing.T, name string, differences map[string]string, reviewed map[string]string) {
	t.Helper()
	paths := make([]string, 0, len(differences))
	for path := range differences {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	for _, path := range paths {
		if reviewed[path] == "" {
			t.Errorf("%s: %s differs from upstream's default (%s) and is not on the reviewed override list", name, path, differences[path])
		}
	}
	for path, reason := range reviewed {
		if _, differs := differences[path]; !differs {
			t.Errorf("%s: %s is on the override list but now equals upstream's default: remove it", name, path)
		}
		if strings.TrimSpace(reason) == "" {
			t.Errorf("%s: override %s has no reason", name, path)
		}
	}
}

// keyCoverage maps to a description each key of an example config that no Go
// field holds, and each Go field the example never sets. Either way the
// default is not what upstream ships: a key nothing reads is dead, a field the
// example omits stays zero. skip names fields held elsewhere.
func keyCoverage(node *yaml.Node, typ reflect.Type, path string, skip map[string]bool) map[string]string {
	problems := map[string]string{}
	fields := map[string]reflect.StructField{}
	for index := 0; index < typ.NumField(); index++ {
		if name := yamlName(typ.Field(index)); name != "" && !skip[joinPath(path, name)] {
			fields[name] = typ.Field(index)
		}
	}
	present := map[string]*yaml.Node{}
	for index := 0; index+1 < len(node.Content); index += 2 {
		present[node.Content[index].Value] = node.Content[index+1]
	}
	for name, value := range present {
		field, known := fields[name]
		switch {
		case !known:
			problems[joinPath(path, name)] = "upstream's example has a key no Go field holds"
		case field.Type.Kind() == reflect.Struct && value.Kind == yaml.MappingNode:
			for key, problem := range keyCoverage(value, field.Type, joinPath(path, name), skip) {
				problems[key] = problem
			}
		}
	}
	for name := range fields {
		if present[name] == nil {
			problems[joinPath(path, name)] = "a Go field is missing from upstream's example, so it stays zero"
		}
	}
	return problems
}

func requireKeyCoverage(t *testing.T, name string, node *yaml.Node, typ reflect.Type, skip map[string]bool, reviewed map[string]string) {
	t.Helper()
	problems := keyCoverage(node, typ, "", skip)
	differences := map[string]string{}
	for path, problem := range problems {
		differences[path] = problem
	}
	requireReviewedOverrides(t, name+" example keys", differences, reviewed)
}

func exampleNode(t *testing.T, example []byte) *yaml.Node {
	t.Helper()
	var document yaml.Node
	if err := yaml.Unmarshal(example, &document); err != nil {
		t.Fatal(err)
	}
	return document.Content[0]
}

func upstreamExample(t *testing.T, example string, config any) {
	t.Helper()
	if err := yaml.Unmarshal([]byte(example), config); err != nil {
		t.Fatal(err)
	}
}

// A field upstream adds to a connector's Config without adding its default to
// the example, and a key the example ships that no field reads, are both
// reported, so a version bump cannot slip one past review.
func TestKeyCoverageReportsFieldsAndKeysTheOtherSideLacks(t *testing.T) {
	type nested struct {
		Depth int `yaml:"depth"`
	}
	type config struct {
		Kept    int    `yaml:"kept"`
		Added   int    `yaml:"added"`
		Nested  nested `yaml:"nested"`
		private int    `yaml:"private"`
	}
	_ = config{}.private
	example := exampleNode(t, []byte("kept: 1\nrenamed: 2\nnested: {}\n"))
	got := keyCoverage(example, reflect.TypeFor[config](), "", nil)
	want := map[string]string{
		"added":        "a Go field is missing from upstream's example, so it stays zero",
		"renamed":      "upstream's example has a key no Go field holds",
		"nested.depth": "a Go field is missing from upstream's example, so it stays zero",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("key coverage = %v, want %v", got, want)
	}
}

func TestWhatsAppConfigDiffersFromUpstreamOnlyByReviewedOverrides(t *testing.T) {
	var upstream wa.Config
	upstreamExample(t, wa.ExampleConfig, &upstream)
	effective := openWhatsAppSourceRuntime(t).whatsAppSource.Config
	differences := map[string]string{}
	configDifferences(reflect.ValueOf(upstream), reflect.ValueOf(effective), "", differences)
	requireReviewedOverrides(t, "WhatsApp", differences, whatsAppOverrides)
	requireKeyCoverage(t, "WhatsApp", exampleNode(t, []byte(wa.ExampleConfig)), reflect.TypeFor[wa.Config](), nil, whatsAppNotShipped)
}

func TestMessengerConfigDiffersFromUpstreamOnlyByReviewedOverrides(t *testing.T) {
	var upstream connector.Config
	upstreamExample(t, connector.ExampleConfig, &upstream)
	runtime, _ := openMetaRuntime(t, "facebook_messenger")
	effective := runtime.bridge.Network.(*connector.MetaConnector).Config
	differences := map[string]string{}
	configDifferences(reflect.ValueOf(upstream), reflect.ValueOf(effective), "", differences)
	requireReviewedOverrides(t, "Messenger", differences, messengerOverrides)
	requireKeyCoverage(t, "Messenger", exampleNode(t, []byte(connector.ExampleConfig)), reflect.TypeFor[connector.Config](), nil, messengerNotShipped)
}

func TestInstagramConfigDiffersFromUpstreamOnlyByReviewedOverrides(t *testing.T) {
	var upstream igconnector.Config
	upstreamExample(t, igconnector.ExampleConfig, &upstream)
	runtime, _ := openMetaRuntime(t, "instagram")
	effective := runtime.bridge.Network.(*igconnector.IGConnector).Config
	differences := map[string]string{}
	configDifferences(reflect.ValueOf(upstream), reflect.ValueOf(effective), "", differences)
	requireReviewedOverrides(t, "Instagram", differences, instagramOverrides)
	requireKeyCoverage(t, "Instagram", exampleNode(t, []byte(igconnector.ExampleConfig)), reflect.TypeFor[igconnector.Config](), nil, instagramNotShipped)
}

// bridgev2Example reads the bridge: and backfill: sections of the pinned
// mautrix module's own example config, the source the embedded copy must
// match.
func bridgev2Example(t *testing.T) []byte {
	t.Helper()
	output, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}}", "maunium.net/go/mautrix").Output()
	if err != nil {
		t.Fatalf("locate the pinned mautrix: %v", err)
	}
	document, err := os.ReadFile(filepath.Join(strings.TrimSpace(string(output)), "bridgev2", "matrix", "mxmain", "example-config.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	return document
}

func TestBridgeConfigDiffersFromUpstreamOnlyByReviewedOverrides(t *testing.T) {
	upstream, err := parseBridgeConfig(bridgev2Example(t))
	if err != nil {
		t.Fatal(err)
	}
	for network, openRuntime := range map[string]func() *Runtime{
		"whatsapp":           func() *Runtime { return openWhatsAppSourceRuntime(t) },
		"facebook_messenger": func() *Runtime { runtime, _ := openMetaRuntime(t, "facebook_messenger"); return runtime },
		"instagram":          func() *Runtime { runtime, _ := openMetaRuntime(t, "instagram"); return runtime },
	} {
		effective := openRuntime().bridge.Config
		differences := map[string]string{}
		configDifferences(reflect.ValueOf(upstream), reflect.ValueOf(*effective), "", differences)
		reviewed := map[string]string{}
		for path, reason := range bridgeOverrides {
			reviewed[path] = reason
		}
		if network == "whatsapp" {
			for path, reason := range whatsAppBackfillOverrides {
				reviewed[path] = reason
			}
		}
		requireReviewedOverrides(t, "bridgev2 for "+network, differences, reviewed)
	}
}

// bridgev2 ships its example config only inside a command package the app
// cannot import, so the sections are embedded as a copy. The copy must stay
// what the pinned version ships.
func TestBridgeDefaultsAreUpstreamsShippedSections(t *testing.T) {
	sections := func(document []byte) map[string]any {
		var all map[string]any
		if err := yaml.Unmarshal(document, &all); err != nil {
			t.Fatal(err)
		}
		return map[string]any{"bridge": all["bridge"], "backfill": all["backfill"]}
	}
	if !reflect.DeepEqual(sections(bridgev2Defaults), sections(bridgev2Example(t))) {
		t.Error("bridgev2_defaults.yaml differs from the pinned mautrix's bridge: and backfill: sections; read the difference and copy them again")
	}
	root := exampleNode(t, bridgev2Defaults)
	fields := map[string]*yaml.Node{}
	for index := 0; index+1 < len(root.Content); index += 2 {
		fields[root.Content[index].Value] = root.Content[index+1]
	}
	// BridgeConfig also holds the backfill section, which the file keeps at
	// the top level.
	requireKeyCoverage(t, "bridge", fields["bridge"], reflect.TypeFor[bridgeconfig.BridgeConfig](), map[string]bool{"backfill": true}, bridgeNotShipped)
	requireKeyCoverage(t, "backfill", fields["backfill"], reflect.TypeFor[bridgeconfig.BackfillConfig](), nil, nil)
}

// Defaults the product depends on and takes from upstream. The golden tests
// follow upstream wherever it moves, so the ones whose value matters are
// pinned here: a change in a pinned default fails until someone reads it.
func TestUpstreamDefaultsTheProductReliesOnArePinned(t *testing.T) {
	config := openWhatsAppSourceRuntime(t).whatsAppSource.Config
	if config.MaxMemberSync != -1 {
		t.Errorf("max_member_sync = %d, want -1: zero syncs no group member until they speak, and a group has no size cap (C19)", config.MaxMemberSync)
	}
	if config.HistorySync.MediaRequests.MaxAsyncHandle < 1 {
		t.Errorf("max_async_handle = %d: zero is a semaphore nothing can acquire, so a media retry would wait forever", config.HistorySync.MediaRequests.MaxAsyncHandle)
	}
}

// Meta's connectors format every ghost's name through a template that only a
// decoded config has parsed. A zero config panics on the first name.
func TestMetaConnectorsFormatGhostNames(t *testing.T) {
	messengerRuntime, _ := openMetaRuntime(t, "facebook_messenger")
	messenger := messengerRuntime.bridge.Network.(*connector.MetaConnector).Config
	instagramRuntime, _ := openMetaRuntime(t, "instagram")
	instagram := instagramRuntime.bridge.Network.(*igconnector.IGConnector).Config
	if got := messenger.FormatDisplayname(connector.DisplaynameParams{DisplayName: "Aisha", Username: "aisha.r"}); got != "Aisha" {
		t.Errorf("Messenger name = %q, want the display name", got)
	}
	if got := messenger.FormatDisplayname(connector.DisplaynameParams{ID: 7}); got != "Unknown user" {
		t.Errorf("Messenger name with none known = %q", got)
	}
	if got := instagram.FormatDisplayname(igconnector.DisplaynameParams{Username: "aisha.r"}); got != "aisha.r" {
		t.Errorf("Instagram name = %q, want the username", got)
	}
}

// The reviewed overrides: every setting where the app's effective value is not
// upstream's default, and why. Reasons are one of the app's own identity, the
// platform policy (C130), or the local Matrix, which has one owner, no client
// and no spaces. Adding an entry is a decision.
var (
	whatsAppOverrides = map[string]string{
		"os_name":                 "app identity: the name WhatsApp shows under linked devices",
		"displayname_template":    "app identity: the contact name rule of C122 (saved, first, business, push name, then number), without a network suffix",
		"enable_status_broadcast": "C130 policy: no status broadcast chat",
		"history_sync.media_requests.auto_request_media": "C130 policy: media is not requested from the phone on its own",
		"history_sync.dispatch_wait":                     "C150: chats appear while the import runs, five seconds after a chunk is stored, not a minute after the last one",
		"call_start_notices":                             "local Matrix: a call notice would be a message nobody sent; whether calls show in chats is a product decision, so it stays off as before",
	}
	messengerOverrides = map[string]string{
		"thread_backfill.batch_count": "C130 policy: no older threads are fetched; upstream's -1 is every thread",
		"marketplace_space":           "local Matrix: no spaces, so a marketplace space would be a room no screen lists",
	}
	instagramOverrides = map[string]string{
		"disable_typing": "C130 policy: typing indicators cost two extra connections and show the account active",
	}
	bridgeOverrides = map[string]string{
		"command_prefix":            "app identity: nothing sends commands, upstream's is a template for a bridge's own name",
		"permissions":               "app identity: only the local owner may send, log in and double-puppet; upstream's are example.com entries",
		"split_portals":             "app identity: every chat is the owner's own portal, never shared",
		"phone_numbers_in_profile":  "app identity: ghost rows keep tel: identifiers for the contact name rule",
		"private_chat_portal_meta":  "local Matrix: direct chats are titled at read time (readmodel.chatName), not by the portal",
		"personal_filtering_spaces": "local Matrix: no spaces, so the per-login space and its child events would be extra rooms and writes",
		"bridge_status_notices":     "local Matrix: no management room to post to; the app reads the bridge status itself",
		"portal_event_buffer":       "local Matrix: one chat backfills at a time on the history sync's goroutine; upstream's 64 starts a backfill goroutine per chat, all at once, over one database writer",
		"kick_matrix_users":         "local Matrix: the one Matrix user is the owner, who must never be removed from a chat",
		"mute_only_on_create":       "local Matrix: a mute only ever comes from the source, at any time (WhatsApp syncs the owner's other device); upstream's true applies it only when the portal is created, so a chat muted later kept notifying",
	}
	whatsAppBackfillOverrides = map[string]string{
		"backfill.enabled":              "C130 policy: a new WhatsApp chat gets its history, one local event per message (the hotfix 9b1ad216)",
		"backfill.max_initial_messages": "C130 policy: two history windows of one chat instead of upstream's 50 (the hotfix 9b1ad216)",
	}
	// Go fields the example config omits, so they stay zero: upstream's choice,
	// reviewed.
	whatsAppNotShipped  = map[string]string{}
	messengerNotShipped = map[string]string{}
	instagramNotShipped = map[string]string{}
	bridgeNotShipped    = map[string]string{
		"outgoing_message_re_id": "upstream's example omits it, so it is off for every bridge run from the example; connectors that re-ID outgoing messages turn it on themselves",
	}
)
