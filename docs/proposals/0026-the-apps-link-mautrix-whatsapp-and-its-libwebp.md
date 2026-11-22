# 0026 · The apps link mautrix-whatsapp, and with it libwebp 1.6.0's C

**Status.** Accepted with changes by the chief architect, 2026-11-22 (1-5). **Author.** Mautrix engineer.
**Ticket.** V2-03, which puts `whatsapp.New` behind `core/api.NewCore`, the gomobile package both apps bind.

## Problem
T5 (`docs/product.md`): "The core takes C only by proposal." mautrix-whatsapp imports `go.mau.fi/webp` v0.3.0, which
compiles libwebp 1.6.0's C (V2-27's security review). Until now only test binaries linked the connector. The moment
`NewCore` builds the core over `whatsapp.New()`, that C enters Core.xcframework and core.aar.

libwebp is called once, `cwebp.Encode` (`pkg/msgconv/from-matrix.go:514`), when the user sends a sticker that is not a
square WebP (:633), on pixels Go has just decoded (:486). go.mau.fi/webp v0.3.0 has no init: its `Register`
(`reader.go:99`) is called only from its own test. msgconv blank-imports `golang.org/x/image/webp`
(`from-whatsapp.go:37`), whose init registers the pure-Go decoder, so every `image.Decode` and `DecodeConfig` in the
process (`wa-location.go:54`, `urlpreview.go:66`, `thumbnail.go:37`, `handlematrix.go:595`, :607, `from-matrix.go:472`,
:486) decodes WebP in Go.

## Proposal
Accept libwebp's C in the core for v1, on these terms:
- the C runs only on the phone, in the core's process, which holds that user's own sessions and nothing of another's;
  T5's server rules are unchanged, and the server links no connector;
- A libwebp fix lands as a newer go.mau.fi/webp in core/go.mod, or as a carried patch until one exists (RFC §5.3).
  Each mautrix-whatsapp bump's third_party/gen diff is read for new go.mau.fi/webp calls; one that gives libwebp bytes
  to parse needs a proposal;
- a libwebp CVE is a bump-now event for the mautrix engineer, on the security engineer's call.

## Cost
No code: one import in `core/api`. Both apps carry libwebp's encoder and decoder (size unmeasured). No contact's bytes
reach libwebp: the core decodes every image in Go.

## Considered
- A build tag or an upstream option that drops `go.mau.fi/webp`: mautrix-whatsapp has none; outgoing stickers would
  break, and an upstream change is publication (owner).
- Holding the connector out of the apps until a pure-Go WebP encoder exists: it blocks V2-107 and V2-10.
