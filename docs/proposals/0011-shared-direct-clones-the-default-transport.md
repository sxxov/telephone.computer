# 0011 · shared/direct clones the default transport, by validateonce's one exemption

**Status.** Proposed 2026-11-08. **Author.** server engineer, for the tooling engineer, who owns validateonce's
environment rule. **Ticket.** V2-30 (its round-4 conformance review).

## Problem

validateonce lets only server/config and a main package name `net/http.DefaultTransport`, whose `Proxy` reads the
environment, so `shared/direct` wrote the transport's settings out by hand: a copy that goes stale at the next Go
release, which may change a timeout or add a setting the copy lacks.

## Proposal

`cloners` (`tools/analyzers/validateonce`) lets `shared/direct` alone, by its exact path, name `DefaultTransport`, to
clone it and set `Proxy` nil. Marked cases hold that its `DefaultClient`, and any other package's `DefaultTransport`,
stay reported.

## Cost

One map and one condition in the analyzer, and a testdata package; built in V2-30.

## If declined

`shared/direct` goes back to its hand-written transport, which each Go bump checks against net/http's by hand.

**Decision** (chief architect, 2026-11-08). Accepted as built in V2-30: validateonce's `cloners` lets `shared/direct`,
and no package under it or beside it, name `net/http.DefaultTransport`, only to clone it with `Proxy` nil, so every
client keeps a Go release's transport settings and none takes a proxy from the environment. `DefaultClient` and the
package-level requests stay banned there. The hand-written transport it replaces is the copy a Go bump would leave
stale. A second package that needs a banned value comes by proposal, as this one did. Landing adds nothing to the
RFC; the steward pass deletes this file after V2-30 merges.
