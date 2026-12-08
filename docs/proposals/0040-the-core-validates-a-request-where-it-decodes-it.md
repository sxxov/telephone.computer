# 0040 · The core validates a request where it decodes it

**Status.** Open: the chief architect decides it on the measurement below. **Author.** Chief architect, from V2-240's
suggestion (V2-429, the maintenance break after GS).

## Problem

The core has no request validation. No `schema/core/v1` field carries a `buf.validate` rule, and the generated
dispatcher only unmarshals, so each service refuses a bad request by hand: `core/inbox/inbox.go` has `errNoLimit`,
while `ObserveTimeline` and `ObserveContacts` take a `limit` of 0 unchecked. AGENTS.md says to validate only at
boundaries, the generated decoders among them, and the server already does: its Connect handlers run protovalidate.

## Proposal

The generated core dispatcher runs protovalidate on each request it decodes, and answers a violation as an invalid
argument before any service runs. Rules move into the schema (`limit` greater than 0), and the hand checks go.

## What decides it

protovalidate-go evaluates CEL, and the core is a gomobile binary on both phones. Measure the bound core's size
(`build:core:android`'s AAR and the iOS framework) with and without it. Under about 2 MB more, build it; over, keep the
hand checks and write the rules as schema comments the generator turns into plain Go checks.
