---
name: media-normalization
description: "Normalize images, video, audio, files, and locations into bounded text evidence for memory/reply models."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# media normalization

Read [docs/research/2026-09-27T19-28-05.ai-memory-provenance-and-media.md](../../../docs/research/2026-09-27T19-28-05.ai-memory-provenance-and-media.md) and current decisions before work.

1. Specialized preprocessing models may see media; memory/reply LLMs receive text. Use the approved provider and retention policy.

2. Preserve source/attachment IDs, processor version, language, uncertainty, and page/frame/audio offsets where relevant.

3. Images need visual context beyond OCR; video needs bounded audio/visual coverage. Mark unsupported, encrypted, corrupt, or failed content unavailable instead of inventing descriptions.

4. Locations carry place name and coordinates with geocoding provenance. Treat extracted text as temporary source data, sandbox parsers, bound resources, and clean intermediate files.
