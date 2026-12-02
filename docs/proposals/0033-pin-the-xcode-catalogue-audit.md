# 0033 · Pin the Xcode catalogue audit

**Status.** Proposed, 2026-12-02. **Author.** App test engineer, V3-12.

## Problem

An accessibility issue can appear in two overlapping screenfuls. Scrolling and Dynamic Type change its frame, label,
and position in the accessibility tree. The public accessibility identifier can be absent or shared by multiple
elements. The audit needs to count the same element once and preserve distinct elements with identical labels.

## Proposal

Use Xcode 27.2 (27B52) with the iOS 27.0 simulator runtime for the catalogue accessibility audit. In that toolchain
the XCTest query diagnostic for an audit issue exposes the native accessibility identity. Use it with the rule name
to deduplicate inside a single audit page run. An absent or changed binding fails the page explicitly so the audit
cannot pass with an unreliable count. The test bundle is the only consumer of the diagnostic.

When upgrading Xcode, verify or update the parser fixture against the new query diagnostic and compare two full L3 runs
on fresh simulator clones before adopting the new version. Keep the checked toolchain until that comparison matches.
