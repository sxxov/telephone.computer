---
name: mobile-connectors
description: "Integrate native source-network adapters while keeping login sessions and decryption keys on-device."
---

> Rebuild in progress (C94). Where this skill conflicts with [target architecture](../../../docs/architecture/target.md), [banned patterns](../../../docs/architecture/anti-patterns.md) or [plan064](../../../docs/plans/064-production-rebuild.md), those win. Text about reservations, pool-exhaustion errors, tickets, scratch volumes or leases, volume destruction, continuations or sagas describes `legacy/`, and so does any rule that refuses to queue.

# mobile connectors

Read [docs/research/2026-09-27T19-28-00.connector-and-notification-feasibility.md](../../../docs/research/2026-09-27T19-28-00.connector-and-notification-feasibility.md) and current decisions before work.

0. Honor C74/C75 and read [licensing requirements](../../../docs/requirements/connector-licensing.md) before reuse: the direct `whatsmeow` spike is stopped; `mautrix/whatsapp` and `mautrix/meta` are selected candidates. Named Beeper exceptions do not cover us. Map exact dependencies/linkage during integration; keep testing internal until release review of the exact source/notice delivery boundary. Stop earlier if actual integration creates an applicable obligation. No publication is authorized.

1. Begin with approved networks, pinned upstream revisions, licenses, and physical-device proof. A Matrix bridge is not automatically a mobile SDK.

2. Keep credentials in native protected storage. Push-only server credentials require the recorded decision; hosted sessions are not an implicit workaround.

3. Inventory login, text/media/location, history, edits/deletes, receipts, push, and reconnect per network. Use stable source identity across history/live sync and devices.

4. Keep connector lifetime outside React mounts. Persist source cursors and outboxes; reconcile stable send commands with source echoes.

5. Stop if integration requires changed custody, a companion computer, extra persistent raw storage, or unsupported permissions.
