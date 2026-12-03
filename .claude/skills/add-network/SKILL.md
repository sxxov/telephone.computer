---
name: add-network
description: Add a chat network the core reaches through a mautrix bridgev2 connector (Instagram, Messenger, Signal, any mautrix bridge), as a package in core/networks: its connector, config overrides, liveness probe and history. Use when the core gains a network, or a network package's shape changes.
---

# Add a network

## Steps
1. Read the upstream connector's example config and its `NetworkConnector`, and how Beeper ships the bridge, before
   writing code. Any upstream defect you meet gets a replay case, a fix, an upstream pull request (the owner
   publishes it) and a carried patch in `third_party/patches/<module>/NNNN-<slug>.patch`, which `mise run gen`
   applies; never a wrapper around it.
2. Create `core/networks/<name>/<name>.go`: the package doc says which network it is and what sits beside it, and
   `New` returns a `*bridge.Network` with the upstream connector, the bridge's config, the probe and the history. Wrap
   the connector in a type of the package's own only to add what upstream lacks, such as a login flow.
3. Create `core/networks/<name>/config/config.go`: one function returns upstream's example config for the connector
   with only the values the core needs changed, and `BuildBridge` starts from `bridge.BuildConfig` and adds what the
   network needs. Golden-diff both against upstream's examples in `core/networks/<name>/config/testdata/upstream.diff`.
4. Write `probe`, a `bridge.Probe`: one round trip the network answers, which fails at once when the login is not
   connected and returns once its context ends.
5. Set the network's `bridge.History` in `core/networks/<name>/history.go` when it hands over messages before
   bridgev2 backfills them, or holds back a second history request while one may still be answered; otherwise leave
   the zero value.
6. Put a process-wide logger the network's libraries set up in a leaf package beside it, routed to the bridge's log
   by the wrapper's `Init`, so no line keeps its text.
7. List each protocol library the network imports that is not a mautrix connector in
   `tools/analyzers/upstream/upstream.go#protocolClients`, so only `core/networks` may import it.
8. A recorder tap, if the connector offers a hook that sees raw events, goes in
   `core/networks/<name>/recorder_tap.go` under `//go:build recorder`. The tap analyzer knows only mautrix-whatsapp's
   hook (`tools/analyzers/tap/tap.go#Hook`): teach it the new connector's hook in the same change, or nothing checks
   that the hook is set only there.
9. Add the package's word to `tools/lint/packages.txt`. `core/api/api.go#NewCore` is the one place that hands
   `core.New` its network, and `core.New` takes one, so a second network needs it to take several first: a
   refactor, or a proposal if it passes the rule of two's size.
10. Test by the `add-test` recipe: the config's golden, the probe over the network's fake, and each behaviour as a
    replay case under `testdata/<case>/` once a test account has recorded one.

## Reference
- `core/networks/whatsapp/whatsapp.go#New`: the network the core builds; `core/networks/whatsapp/whatsapp.go#whatsApp`
  wraps the connector to route a logger and add login flows.
- `core/networks/whatsapp/config/config.go#BuildNetwork` and `core/networks/whatsapp/config/config.go#BuildBridge`:
  the overrides; `core/networks/whatsapp/config/config_test.go#TestTheConfigDiffersFromUpstreamsExampleAsTheGoldenShows`
  and `core/networks/whatsapp/config/testdata/upstream.diff`: their golden diff.
- `core/networks/whatsapp/probe.go#probe`: the liveness probe; `core/bridge/bridge.go#Probe` says what it promises.
- `core/networks/whatsapp/history.go#countPending`: what the phone holds that bridgev2 has not backfilled;
  `core/bridge/history.go#History` says what each field asks.
- `core/networks/whatsapp/libsignal/libsignal.go#RouteLogger`: a process-wide logger routed to the bridge's.
- `core/networks/whatsapp/recorder_tap.go`: the recorder's tap.
- `core/bridge/bridge.go#Network` and `core/bridge/bridge.go#Open`: what a network package hands the core, and how
  the core opens it.

## Done when
- `mise run check` passes: the networks and upstream analyzers find no network name or protocol client outside
  `core/networks`, and the tap analyzer, taught the connector's hook, finds it set only in
  `core/networks/<name>/recorder_tap.go`.
- The config's golden diff holds only the values the core changes, and each carried patch names its upstream pull
  request.

## Anti-patterns
- A network's name, or its id format, tested outside `core/networks`: say the difference through the chat's
  capabilities.
- Reading or writing upstream's tables, or a `Dangerous*` call: use bridgev2's extension points.
- A config value copied from upstream's example unchanged: leave it to the example, so the golden shows only ours.
