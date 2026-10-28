---
name: acceptance-evidence
description: "Decide whether a change is done: the step 7 gate, named realistic-volume scenarios, metrics, and correctly labelled device/staging evidence."
---

# Acceptance evidence

Read [the definition of done](../../../docs/agents/gate.md#definition-of-done) and the **Exit** line of the current plan064 phase.

1. The gate ([gate.md](../../../docs/agents/gate.md)) must be green on exactly the committed tree: the card's acceptance commands, the tests the change reaches (`bun run test:affected`), and the static checks; the full gate runs once per merge (C149). `bun run ci` and whole tiers run only when the owner asks (C116). Never skip, loosen or quarantine a check to get there; quarantine needs an owner, a reason and a date (`tests/quarantine.json`).
2. The capability must be reachable from an app entrypoint and exercised end to end through public interfaces. A unit test of an unwired function is not acceptance (AP-02).
3. Scenarios use realistic volume and failure injection:
   - 50,000-message history with worker kills (Phase 2)
   - 2 API replicas with one killed mid-request (Phase 1)
   - a 50-member group with 200 memories each (Phase 3)

   One successful manual run is not evidence (AP-15).
4. Check metrics or logs for the scenario: counts, durations, cost. Logs are allowlisted fields only and never contain content.
5. Label each piece of evidence by type: ci, scenario, metrics, simulator, physical device, staging, production. Notifications and background behaviour need physical-device evidence.
6. Use only synthetic fixtures, or fixtures the owner has expressly consented to. Never commit private chats.
7. Ledger entry: at most 5 lines, naming the commit, the gate result and the scenario result.
