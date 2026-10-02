# Plan 042 — Honest saved WhatsApp state in Connections

Status: **principal-approved application scope under C72/C77**, 2026-10-03, Asia/Kuala_Lumpur. One-file `messenger/App.tsx` UI change only, with senior final-diff review. The in-place Plan 040 install retained the saved WhatsApp device/login/lineage; two naturally arriving messages entered the local Store and one chat rendered in the Simulator. That verifies the tested recent-chat route. It does not prove history import, continuous socket health or physical-device behavior.

## Current mismatch

`App.tsx` already loads linked accounts per network through `openConnector` and `listLinkedAccounts`, but it collapses success and failure into a single inventory sentence. Connections always shows “Link WhatsApp with a phone code” when no attempt is active. A retained account can therefore appear beside an action that sounds necessary to regain it. Native `StartWhatsAppPhoneLogin` deliberately rejects when any cached WhatsApp login or prior WhatsApp source evidence exists; a failed inventory read is not evidence that pairing is safe.

## Resolved scope

Track WhatsApp's own inventory load as `loading | ready | unavailable`, using the existing inventory run token so a stale async result cannot update the current screen. Derive whether a saved WhatsApp account exists from the already loaded `accounts.some(account => account.connection.network === "whatsapp")` only after the WhatsApp fetch succeeds. An open/read failure is `unavailable`, never an empty result. While `loading`, display “Checking saved WhatsApp account.” When ready with a saved account, display exactly “WhatsApp account saved on this device.” When `unavailable`, display “Could not check saved WhatsApp account.” These are local inventory statements, not connected-socket or whole-history statements.

Show the existing phone-code button only when WhatsApp inventory is `ready` and no saved WhatsApp account is in the loaded result. Leave the generic failed fresh-start status unchanged; no native error-string parsing or new protocol is in scope. Do not add a reconnect button, account navigation, new native call, another pairing path, or background poller. Instagram/Messenger loading remains as it is. The existing Chats recent sample is the route to naturally received messages.

### Code fit

`messenger/App.tsx` owns the additional local state and updates it only in the WhatsApp iteration of its existing inventory effect:

```tsx
const [whatsAppInventory, setWhatsAppInventory] =
  useState<"loading" | "ready" | "unavailable">("loading");
// In the existing WhatsApp open/list branch, under inventoryRun.current === run:
setWhatsAppInventory("ready");
// In that branch's catch, under the same run check:
setWhatsAppInventory("unavailable");
```

## Approved edit and verification sequence

1. Add the local state beside the existing `inventoryStatus` state. Reset it to `loading` in the same inventory effect that resets accounts. In the WhatsApp success branch, queue `setAccounts` before `setWhatsAppInventory("ready")`, after the existing run-token check. In the catch branch set `unavailable` only for WhatsApp and the still-current run. Keep all other inventory and pagination behavior.
2. Derive `hasSavedWhatsAppAccount` directly from the existing loaded accounts with a canonically annotated callback. Render the three exact copy strings as local status text. Add only the following conditions to the existing fresh-pairing JSX gate; preserve `metaNetwork`, `loginActive` and `loginBusy` behavior:

   ```tsx
   whatsAppInventory === "ready" && !hasSavedWhatsAppAccount
   ```

   No new source call, status API, error parsing, reconnection, helper, navigation or native change is needed.
3. Run the existing lint, root/mobile typechecks, lint tests and focused file format/diff checks. Have the senior review the actual diff. Rebuild the normal signed iOS26.5 Simulator app and install in place, preserving the paired container. Verify the saved-account text and absence of the fresh-pairing CTA. Review loading/unavailable/empty and stale-run branches statically; label those unexercised runtime cases. No mirrored implementation test or reset of the real account is required. No new test send, relink or source-history request is part of this slice.

## Execution and evidence — 2026-10-03

Root implemented the approved one-file change, and the senior reviewed its actual diff without a blocker. Lint, root/mobile typechecks, focused App formatting and `git diff --check` pass using the isolated Bun1.4.2 runtime with `.env` disabled. The required lint suite passes6/192; no whole canonical rerun is needed for this reversible display change, and C88 remains open.

The normal signed iOS26.5 Simulator Release build passed, installed over the paired app, and restarted through its ordinary entrypoint. Connections displays exactly “WhatsApp account saved on this device” and has no phone-code pairing CTA. Returning to Chats still shows one loaded account and one recent chat. Read-only metadata remains one device/login/lineage, two local events and native schema/compat13/13. Private ignored console has no panic/fatal at this checkpoint. Loading/unavailable/empty and stale completion branches were reviewed statically; those runtime cases were not manufactured by resetting or failing the owner's saved account. No test send, relink, browser-token import, history activation, provider/cloud/Fly/Android action or spending occurred.
