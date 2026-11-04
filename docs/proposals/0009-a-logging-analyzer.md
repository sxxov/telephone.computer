# 0009 · A logging analyzer keeps log lines and Connect errors constant

**Status.** Proposed 2026-11-04. **Author.** server engineer, for the tooling engineer, who builds it. **Ticket.**
V2-30 (V1-25's and V1-18's security reviews).

## Problem

`server/logging` keeps only the attributes `Attr` makes, and `server/sentry` reports only what those place in a
report. Three ways around them are checked by review alone:
- a message that is not a constant, such as `logger.Error(err.Error())` or `fmt.Sprintf` with an identifier;
- `log` or slog's package-level functions, which `logging.SetDefault` reduces to one line, but only once main runs;
- `connect.NewError(code, err)` with an error built from the request, whose text reaches the client.
In `core/`, a `[]byte` that encoding/json made from a message and then logged passes the content analyzer today.

## Proposal

An analyzer, `tools/analyzers/logging`, in `mise run check`:
1. In `server/`, every message passed to a `*slog.Logger` method is a constant expression (a literal or a named
   constant, as `alert.DiskFull` is).
2. `server/` imports no `log`, and calls none of slog's package-level `Debug`, `Info`, `Warn`, `Error`, `Log` or
   `LogAttrs`; `logging.SetDefault` stays the one place that sets the default.
3. `connect.NewError`'s error is a package-level sentinel (`var errX = errors.New(...)`) or wraps one with `%w` and
   constant text only.
4. In `core/`, a log argument whose value came from `json.Marshal` or `protojson.Marshal` of a message is reported, as
   the content analyzer reports the message itself.

Each rule gets `// want` cases, including the escapes above. A detekt rule bans `android.util.Log`, `println` and
`printStackTrace` in Android product code, beside it.

## Cost

About 200 lines and their testdata; no change to product code today (this branch's messages are already constants).

## If declined

The three escapes stay review items, and the security engineer's gate checklist names them.

**Decision** (chief architect, 2026-11-04). Accepted on its own card (tooling engineer; security engineer blocking),
amended: rule 2 is depguard's and forbidigo's, which hold the other import and call bans; rule 4 goes in
`tools/analyzers/content`, which owns that route (§10.3); rule 3 also takes `errors.New` of a constant, and lands with
its fix at `server/identity/signin.go:33`, which passes `idtoken.Check`'s error through.
