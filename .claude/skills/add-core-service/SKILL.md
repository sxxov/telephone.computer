---
name: add-core-service
description: Serve a core API service (a `service` in schema/core/v1) from its own Go package in core/, or move a service's methods out of another package. Use when a core service gains its first real method, when its Unimplemented stub is replaced, or when one service needs another's state.
---

# Add a core service

## Steps
1. Declare the service and its methods in `schema/core/v1/<name>.proto`, in a commit of their own, and run
   `mise run gen`: `corev1.Services` gains a field and the generator an `Unimplemented<Name>Service`, which the root
   sets until the package exists. That commit carries what gen writes from it and the root's stub, as `check:gen`
   holds every gen/ folder to schema/ at each commit; callers come after. A server enum the apps read joins
   `buf.gen.apps.yaml`: its file in the input paths, its full name in both plugins' types; the core template's inputs
   would give Go a second descriptor tree of it. The generator holds each message to what the apps' types can say
   (`tools/cmd/codegen/codegen.go#checkMessage`): a oneof is the only member of its message, so a row with a oneof and
   other fields wraps the oneof in a message of its own; a message or timestamp that may be absent is `optional`, as
   `last_activity_at` in `schema/core/v1/inbox.proto`, which the apps read as absent; and a message field added to an
   existing request is `optional`, so the apps' calls of its default constructor (Swift's `StartRequest()`) still
   build. An observed method answers `bool snapshot = 1; repeated <Row> rows = 2; repeated RowChange changes = 3;`
   with rows that start with `string key = 1` (`tools/cmd/codegen/codegen.go#findObservedRow`), so a stream of one
   state answers one keyed row, as `ObserveSetupResponse` does in `schema/core/v1/setup.proto`.
2. Create `core/<name>/<name>.go`: the package doc says what the service serves; `Service` embeds the
   `Unimplemented<Name>Service`, so a method it does not define fails with `errors.ErrUnsupported`; one field per
   read it needs, as a function value (`func() (*store.Store, error)`), never the lifecycle itself.
3. Write `New`, taking those reads and a `*slog.Logger` if it logs, in the order the struct holds them.
4. Put the methods in files named for what they carry (`core/account/link.go` for linking), never a file per kind of
   declaration. A read's error goes back untouched: before Start it is the lifecycle's `ErrNotStarted`, which the app
   tells apart.
5. Work the service starts and must end (a goroutine, a run) gets a `Close`, which waits for it, and must end under
   the lifecycle's turn before the bridge stops. Today `core/core.go#Core.Close` passes the lifecycle's `Close` one
   function, account's; a second service with a `Close` makes that one function call both, in `Core.Close`.
6. In `core/core.go#New`, replace the stub in the `Services` literal with `<name>.New(...)`, passing the lifecycle's
   reads (`core/lifecycle/lifecycle.go#Service.LoadStore`, `Service.LoadBridge`, `Service.LoadMatrix`,
   `Service.ListNetworkNames`). A read the lifecycle lacks is a method there, named with a verb.
7. Add `core/<name>/**` to the `services` depguard rule in `.golangci.yml`, with a deny line for its path: proposal
   0030 sanctions this edit, which only extends the rule. Add the package's word to `tools/lint/packages.txt`.
8. Test each file beside it by the `add-test` recipe: hand `New` reads over a store or bridge the test opens, without
   Start. A test that needs two services is a flow, in `core/flows/<flow>/` through `Core.Services`
   (`core/flows/linking`).
9. Add the package's row to the layout table in `docs/architecture/rfc-v3.md` section 5.2, and change nothing else
   there: the RFC is locked, and the table lists each package.

## Reference
- `core/account/account.go#Service`: the stub embedded, a read as a function value, the logger, in-memory state.
- `core/account/account.go#New` and `core/account/account.go#Service.Close`: the constructor, and ending what it
  started.
- `core/account/link.go#Service.StartLink`: a method that loads its read and returns the error untouched.
- `core/account/link_test.go#startLinking`: a service over a bridge the test opens, with no lifecycle.
- `core/inbox/inbox.go#Service.ObserveInbox`: the smallest service, one stream over two reads.
- `core/core.go#New`: the one `Services` literal. `core/core_test.go#TestNewServesEveryService`: no field is unset.
- `tools/internal/served/served.go#FormatServicesField`: how a service's name becomes its field.

## Done when
- `mise run check` passes, the depguard `services` rule included.
- `core/core.go#New` sets the field to the package's `New`, and no other package defines the service's methods.

## Anti-patterns
- Importing `core/lifecycle`, another service or the root package: take the read as a function value.
- A method added to the root `core` package or the lifecycle for another service: it goes in that service's package.
- An interface written to fake the lifecycle in a test: pass a closure over a store or bridge the test opens.
- Wrapping a read's error: return it as is, so `ErrNotStarted` reaches the app.
