# 0030 · Each core API service is served from its own package

**Status.** Approved by the owner, 2026-12-02. **Author.** Chief architect. **Ticket.** V2-127; V2-129 builds it.

**Why.** Every core API method is a method on `*Core` in `core/core`, and Go methods can't span packages. Rule 6 of
0029 needs a type per service, shared state below them all, and one place that composes and closes them.

## Proposal
1. **Packages.** A package per served service, named for it, its main file holding its doc and `Service`:
   `core/account`, `core/chat`, `core/contact`, `core/inbox`, `core/lifecycle` (not the working paper's `core/chats`).
   Message and Suggestion get theirs with their first method. PlatformHostService is the app's (`core/host`).
2. **Dispatch.** The generator replaces `API` and `UnimplementedAPI` with `corev1.Services`, a field per service
   (`Account AccountService` …), and an `Unimplemented<Name>Service` each `Service` embeds. `Call` and `Subscribe`
   take `*Services`, `core/api` still their one caller, and a field holds its stub until its package exists.
3. **State.** `core/lifecycle` owns what its calls open and drive: the turn, Start's store, bridge, Matrix side and
   memory windows, the foreground loops, Wake's passes, the probe and `ErrNotStarted`. Its reads `LoadStore`,
   `LoadBridge` and `LoadMatrix` return `ErrNotStarted` for nil, which each call that tolerates nil today ignores.
   `ListNetworkNames` replaces `networkNames`. `Network` and `openNetworkBridge` join `Build` and `Stop` as
   `bridge.Network` and `bridge.Open`.
4. **Direction.** A service takes the reads it needs as function values (`account.New(life.LoadBridge, log)`). It
   imports neither lifecycle nor another service, so it cannot make a lifecycle call, and its test hands it a fake
   bridge without Start. A depguard rule holds this; the layout test holds one `Services` literal.
5. **Root.** `core/core` becomes the module root's package `core`, in the root's `core.go`, which holds its doc.
   `New(host, transport, network)` makes the process logger, lifecycle, each service over its reads, then the
   `Services` literal: the composition is the dependency graph. The host goes to chat (the time zone) and lifecycle
   (the sync client). It gives `core/api` and tests `Services`, `TrackLifecycleCall` and `Close`.
6. **Close** is `life.Close(links.Close)`, `links` being account's: under the turn, lifecycle stops the search rebuild
   and uploads, waits for each Wake's pass, calls it, stops the bridge, drops the windows and closes core.sqlite.

## Worked service: account (linking)
- `account.go`: `Service{UnimplementedAccountService; bridge; log; runs}`, `New`, and `Close`, which ends every link
  run, keeping any account it linked, and waits until no connector runs a step.
- `link.go`: LoginFlows, StartLogin, SubmitLoginStep, CancelLogin and ObserveLogin, and the runs by key and by flow.
- `link_run.go`: type `linkRun` (today's `login`) with `run` (`driveLogin`), `advanceStep` (`advance`), `showRow`
  (`show`), `readRows` (`read`), `submit`, `fail` and `end`.
- `link_run_test.go` tests one step transition at a time over a scripted `LoginProcess`. `login_test.go`'s flow half
  moves as `link_test.go` until V2-131 takes it to `core/flows/linking`. Anything moved meets each rule where it lands.

## Considered
- One root type embedding each `Service`: the fields collide, and a stub beside them makes each method ambiguous.
- Services built at Start (each needs a stub before it), or holding `*lifecycle.Service` (each could drive the
  lifecycle). A state package beside lifecycle is a second owner; `core/device` renames what the root already is.
